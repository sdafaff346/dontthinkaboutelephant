// ---------------------------------------------------------------- recall corpus
// Retrieval units: extracted events, archived (compacted) notes and the original
// text of summarized messages. Each unit has a stable numeric hash.

// Same FNV-1a hash as before (stored vector ids depend on it), memoized: the corpus is rebuilt
// before every reply and hashing thousands of chunks again was the slowest part.
const HASH_CACHE = new Map();

function hashString(str) {
    const hit = HASH_CACHE.get(str);
    if (hit !== undefined) return hit;
    const h = fnv1a(str);
    if (HASH_CACHE.size > 6000) HASH_CACHE.clear();
    HASH_CACHE.set(str, h);
    return h;
}

function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) || 1;
}

// Lists in old or hand-edited memory can be a string or missing.
const asList = (v) => (Array.isArray(v) ? v.filter(x => x != null && String(x).trim()).map(String) : typeof v === 'string' && v.trim() ? v.split(/\s*[,，、]\s*/).filter(Boolean) : []);

function eventEmbedText(e) {
    const bits = [e.text];
    if (asList(e.characters).length) bits.push(`Characters: ${asList(e.characters).join(', ')}`);
    if (e.place) bits.push(`Place: ${e.place}`);
    if (asList(e.items).length) bits.push(`Items: ${asList(e.items).join(', ')}`);
    if (asList(e.keywords).length) bits.push(`Keywords: ${asList(e.keywords).join(', ')}`);
    if (asList(e.tags).length) bits.push(`Tags: ${asList(e.tags).join(', ')}`);
    if (e.mail) bits.push(`Message ${[e.mail.from, e.mail.to].filter(Boolean).join(' -> ')}${e.mail.quote ? `: "${e.mail.quote}"` : ''}`);
    return bits.join(' | ');
}

// What recall puts in the prompt for an event. v2.8.3: the line on what it means to the
// character follows the event, so the reply keeps the character's side of it, not only the fact.
function eventDisplay(e) {
    let out = e.mail?.quote ? `${e.text} (${e.mail.from || '?'} -> ${e.mail.to || '?'}: "${e.mail.quote}")` : e.text;
    const meaning = typeof e.meaning === 'string' ? e.meaning.trim() : '';
    if (meaning && getSettings().eventMeaning !== false) out += ` — ${meaning}`;
    return out;
}

// Text cut to a length, taken back to the last finished sentence (or word) for showing.
// The searched text stays as it was, so nothing has to be indexed again.
function endAtSentence(text) {
    const floor = text.length * 0.5;
    let end = -1;
    for (const m of text.matchAll(/[.!?。！？…]["'”’」』)*]*(?=\s|$)/g)) if (m.index >= floor) end = m.index + m[0].length;
    if (end < 0) end = text.search(/\s\S*$/);
    return `${(end >= floor ? text.slice(0, end) : text).trimEnd()}…`;
}

function buildCorpus(memory) {
    const s = getSettings();
    const items = [];
    for (const e of memory.events || []) {
        // A note without text (an old import, a field cleared by hand) has nothing to find and
        // would break the list sent to the AI.
        if (!e || typeof e.text !== 'string' || !e.text.trim()) continue;
        const text = eventEmbedText(e);
        items.push({ hash: hashString(`ev|${e.id}|${text}`), kind: 'event', id: e.id, text, display: eventDisplay(e), importance: e.importance || 3, from: e.from, to: e.to, when: e.when || '', keywords: [...asList(e.keywords), ...asList(e.items), ...(e.place ? [String(e.place)] : [])], tags: asList(e.tags), characters: asList(e.characters) });
    }
    // Summaries in the timeline. With layered memory the older ones are not in the always-on
    // block, so recall brings them back when the scene is about them; the ones in the block are
    // left out at search time (hybridRecall), so the index does not change as the window moves.
    for (const n of memory.timeline || []) {
        if (typeof n?.text !== 'string' || !n.text.trim()) continue;
        const text = `${n.title}: ${n.text}${asList(n.keywords).length ? ` | Keywords: ${asList(n.keywords).join(', ')}` : ''}`;
        items.push({ hash: hashString(`nd|${n.id}|${text}`), kind: 'node', nodeId: n.id, tier: n.tier, title: n.title, text, display: `${n.title}: ${n.text}`, importance: n.importance || 3, from: n.from, to: n.to, when: n.when || '', keywords: asList(n.keywords) });
    }
    for (const a of memory.archive || []) {
        if (!a || a.rewound || typeof a.text !== 'string' || !a.text.trim()) continue;
        const text = `${a.title}: ${a.text}${asList(a.keywords).length ? ` | Keywords: ${asList(a.keywords).join(', ')}` : ''}`;
        items.push({ hash: hashString(`ar|${a.id}|${text}`), kind: 'archive', id: a.id, text, display: `${a.title}: ${a.text}${entryLimits(a)}`, importance: a.importance || 3, from: a.from, to: a.to, keywords: asList(a.keywords) });
    }
    const { chat } = ctx();
    const allMode = s.indexAllMessages;
    const rawEnd = allMode ? chat.length - 1 - s.keepRecent : Math.min(memory.cursor, chat.length - 1);
    if ((allMode || s.indexRawMessages) && rawEnd >= 0) {
        const hidden = new Set(rangesToList(memory.hiddenRanges));
        let group = [];
        const flush = () => {
            if (!group.length) return;
            const whole = group.map(g => g.line).join('\n');
            const text = whole.slice(0, s.rawChunkChars);
            // Shown without status bars; the searched text stays, so nothing is indexed again.
            const shown = group.map(g => g.show).filter(Boolean).join('\n') || whole;
            const starred = group.some(g => isStarred(chat[g.i]));
            items.push({ hash: hashString(`raw|${group[0].i}|${text}`), kind: 'raw', text, display: shown.length > s.rawChunkChars ? endAtSentence(shown.slice(0, s.rawChunkChars)) : shown, importance: starred ? 5 : 3, from: group[0].i, to: group[group.length - 1].i });
            // v2.8.35: the rest of long messages. The first item keeps its hash, so it is not indexed again.
            if (whole.length > s.rawChunkChars) {
                for (const t of rawTails(group, s.rawChunkChars, Math.max(0, s.rawChunkChars - (whole.length - group.map(g => g.show).filter(Boolean).join('\n').length)))) {
                    items.push({ hash: hashString(`raw|${t.i}|${t.text}`), kind: 'raw', text: t.text, display: t.text, importance: isStarred(chat[t.i]) ? 5 : 3, from: t.i, to: t.i });
                }
            }
            group = [];
        };
        for (let i = 0; i <= rawEnd; i++) {
            const msg = chat[i];
            if (!msg) continue;
            // All mode: every message with text, including ones hidden by us, by /hide or by other extensions.
            if (isQrMessage(msg)) continue;
            if (!allMode && !(hidden.has(i) || isSummarizable(msg))) continue;
            if (allMode && msg.extra?.isSmallSys) continue;
            const line = messageLine(msg, i);
            if (line.length < 8) continue;
            const show = messageLine(msg, i, { bare: true });
            group.push({ i, line, show: /^\[#[^\]]*\] [^\n]*: $/.test(show) ? '' : show });
            if (group.length >= s.rawChunkMessages) flush();
        }
        flush();
    }
    return items;
}

// ---------------------------------------------------------------- BM25 (keyword side of hybrid search)

const STOPWORDS = new Set(['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'her', 'was', 'one', 'our', 'out', 'his', 'him', 'she', 'they', 'them', 'this', 'that', 'with', 'have', 'from', 'what', 'when', 'were', 'will', 'your', 'into', 'then', 'than', 'just', 'like', 'there', 'their', 'about', 'would', 'could', 'should']);
const CJK_RE = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;

// Korean particles, longest first. "깡이", "깡은", "깡에게서" should all find "깡": a one-syllable
// name has no bigram of its own, so without the bare stem it was never matched.
const KO_PARTICLES = ['에게서', '한테서', '으로서', '으로써', '에서는', '에게는', '이라고', '이라는', '라고', '라는', '에서', '에게', '한테', '께서', '부터', '까지', '처럼', '보다', '으로', '이랑', '하고', '이나', '이며', '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '도', '만', '랑', '로', '나', '아', '야'];
const HANGUL_WORD_RE = /^[\uAC00-\uD7AF]+$/;

function koStem(word) {
    if (!HANGUL_WORD_RE.test(word)) return '';
    for (const j of KO_PARTICLES) {
        if (word.length > j.length && word.endsWith(j)) return word.slice(0, -j.length);
    }
    return '';
}

// Bigrams that come from verb endings and particles: in almost every line, they made
// unrelated scenes look similar (the "29년 전 긴자 대게" kind of recall).
const KO_FILLER = new Set(['었다', '였다', '했다', '한다', '하는', '하고', '해서', '에서', '으로', '니다', '습니', '는데', '지만', '있다', '있었', '었고', '였고', '하지', '않았', '않고', '것이', '것을', '에게', '라고', '이라', '이었', '였던', '었던', '하며', '면서', '다는', '다고', '한테', '까지', '부터', '처럼', '보다', '같은', '같이', '하게', '도록', '는지', '어요', '아요', '해요', '네요', '군요', '지요', '그리', '그녀', '그는', '그가', '그의', '했고', '하던', '하다', '되었', '되어', '된다', '있는', '없는', '않는', '하면', '이다', '였어', '었어', '했어', '이야', '거야', '는다', '는거', '고는']);

// Traditional to simplified Chinese, one character at a time (陳遠 = 陈远, 記得 = 记得), so a
// question in one script finds memories written in the other. Common characters only (the
// simplified side is in the 3,755 most used). Tables generated from OpenCC, Apache License 2.0.
const T2S_PAIRS = '丟丢並并乾干亂乱亞亚佈布佔占併并來来侖仑侶侣侷局係系俠侠俬私倆俩倉仓個个們们倖幸倫伦偉伟側侧偵侦偽伪傑杰傘伞備备傢家傭佣傳传債债傷伤傾倾僅仅僑侨僕仆僞伪僥侥僱雇價价儀仪儁俊億亿儈侩儉俭儘尽償偿優优儲储兇凶兌兑兒儿內内兩两冊册冪幂凈净凍冻凜凛凱凯別别刪删則则剋克剎刹剛刚剝剥剮剐創创剷铲劃划劄札劇剧劉刘劊刽劍剑劑剂勁劲動动務务勛勋勝胜勞劳勢势勳勋勵励勸劝勻匀匯汇區区協协卹恤卻却卽即厠厕厤历厭厌厲厉參参叄叁叢丛吳吴吶呐呂吕員员唸念問问啓启啞哑啟启喚唤喪丧喫吃喬乔單单喲哟嗆呛嗎吗嗚呜嘆叹嘔呕嘗尝嘩哗嘯啸噁恶噓嘘噴喷噸吨噹当嚇吓嚐尝嚙啮嚥咽嚨咙嚮向嚴严囂嚣囌苏囑嘱囪囱國国圍围園园圓圆圖图團团垻坝埰采執执堅坚堯尧報报場场塊块塗涂塢坞塵尘塹堑墊垫墜坠墮堕墰坛墳坟墻墙墾垦壇坛壓压壘垒壜坛壞坏壟垄壩坝壯壮壺壶壽寿夠够夢梦夥伙夾夹奧奥奪夺奬奖奮奋妝妆姦奸娛娱婁娄婦妇媽妈嬌娇嬰婴嬸婶孃娘孫孙學学孿孪宮宫寀采寢寝實实寧宁審审寫写寬宽寵宠寶宝將将專专尋寻對对導导屆届屍尸屜屉屢屡層层屬属岡冈峯峰島岛峽峡崑昆崗岗崙仑嵗岁嶄崭嶺岭嶼屿嶽岳巋岿巒峦巖岩帥帅師师帳帐帶带幀帧幟帜幣币幫帮幷并幹干幾几庫库廁厕廂厢廄厩廈厦廕荫廚厨廟庙廠厂廢废廣广廬庐廳厅弔吊張张強强彆别彈弹彌弥彎弯彔录彙汇彥彦彫雕彿佛後后徑径從从復复徵征徹彻恆恒恥耻悅悦悶闷悽凄惡恶惱恼愛爱慄栗態态慘惨慚惭慣惯慫怂慮虑慶庆慼戚慾欲憂忧憊惫憐怜憑凭憚惮憤愤憫悯憲宪憶忆懇恳應应懞蒙懲惩懶懒懷怀懸悬懼惧懾慑戀恋戰战戲戏戶户扞捍拋抛拚拼挾挟捨舍捱挨捲卷掃扫掄抡掙挣掛挂採采揀拣揚扬換换揮挥損损搖摇搗捣搧扇搶抢摟搂摯挚摳抠摺折摻掺撈捞撐撑撓挠撣掸撥拨撫抚撲扑撻挞撾挝撿捡擁拥擄掳擇择擊击擋挡擔担據据擠挤擡抬擣捣擬拟擯摈擰拧擱搁擲掷擴扩擺摆擻擞擾扰攆撵攏拢攔拦攙搀攜携攝摄攢攒攣挛攤摊攪搅攬揽敍叙敎教敗败敘叙敵敌數数斂敛斃毙斬斩斷断於于旂旗旣既昇升時时晉晋晝昼暈晕暢畅暫暂曆历曉晓曏向曠旷曬晒書书會会朮术東东枱台枴拐柵栅柺拐査查桿杆條条棄弃棊棋棗枣棟栋棧栈棲栖楊杨楓枫業业極极榘矩榦干榮荣構构槍枪槓杠槳桨樁桩樂乐樑梁樓楼標标樞枢樣样樸朴樹树橋桥機机橢椭橫横檔档檢检檯台檸柠檻槛櫃柜櫥橱櫻樱欄栏權权欽钦歎叹歐欧歡欢歲岁歷历歸归殘残殭僵殲歼殺杀殻壳殼壳毀毁毆殴氈毡氣气氫氢氾泛汎泛汙污決决沒没沖冲況况泝溯洩泄洶汹涼凉淒凄淚泪淨净淩凌淪沦淵渊淺浅渙涣減减渦涡測测渾浑湊凑湧涌湯汤準准溝沟溫温溼湿滄沧滅灭滌涤滙汇滬沪滯滞滲渗滷卤滾滚滿满漁渔漚沤漢汉漣涟漬渍漲涨漸渐漿浆潑泼潔洁潛潜潤润潰溃澀涩澆浇澇涝澗涧澤泽澱淀濁浊濃浓濕湿濘泞濛蒙濟济濤涛濫滥濰潍濱滨濺溅濾滤瀉泻瀋沈瀕濒瀝沥瀰弥瀾澜灑洒灕漓灘滩灣湾灤滦災灾為为烏乌烴烃無无煉炼煙烟煥焕煩烦熒荧熱热熾炽燈灯燒烧燙烫營营燦灿燬毁燭烛燴烩燻熏燼烬爍烁爐炉爛烂爭争爲为爺爷爾尔牀床牆墙牴抵牽牵犢犊犧牺狀状狹狭狽狈猙狰猶犹獃呆獄狱獅狮獎奖獨独獰狞獲获獵猎獸兽獺獭獻献現现琱雕琺珐瑣琐瑤瑶瑩莹瑪玛環环瓊琼甕瓮產产産产畝亩畢毕畫画異异畵画當当疇畴疊叠痙痉痠酸痺痹瘋疯瘍疡瘓痪瘡疮瘧疟療疗癒愈癟瘪癡痴癢痒癥症癬癣癰痈癱瘫發发皁皂皚皑皺皱盃杯盜盗盞盏盡尽監监盤盘盧卢盪荡眞真眾众睏困睜睁瞞瞒矇蒙矚瞩矯矫硃朱硯砚碩硕確确碼码磚砖礎础礙碍礦矿礫砾礬矾祕秘祿禄禍祸禦御禮礼禱祷禿秃稅税稈秆稜棱種种稱称穀谷積积穎颖穢秽穩稳穫获窩窝窪洼窮穷窯窑窺窥竄窜竅窍竈灶竊窃竪竖競竞筆笔筍笋箇个箋笺箚札節节範范築筑篩筛簍篓簑蓑簡简簽签簾帘籃篮籌筹籠笼籤签籬篱籮箩籲吁粧妆粵粤糞粪糧粮糰团糾纠紀纪約约紅红紉纫紋纹納纳紐纽純纯紗纱紙纸級级紛纷紡纺紮扎細细紳绅紹绍終终絃弦組组絆绊結结絕绝絛绦絞绞絡络絢绚給给絨绒統统絲丝絶绝絹绢綁绑綉绣綏绥綑捆經经綜综綠绿綢绸綫线維维綱纲網网綳绷綴缀綵彩綸纶綻绽綽绰綿绵緊紧緑绿緒绪緘缄線线緝缉緞缎締缔緣缘編编緩缓緬缅緯纬練练緻致縛缚縣县縧绦縫缝縮缩縱纵縴纤縷缕總总績绩繃绷織织繕缮繞绕繡绣繩绳繪绘繫系繭茧繳缴繹绎繼继續续纍累纏缠纓缨纔才纖纤纜缆缽钵罈坛罎坛罰罚罵骂罷罢羅罗羣群羨羡義义習习翫玩翹翘聖圣聞闻聯联聰聪聲声聳耸聶聂職职聽听聾聋肅肃脅胁脈脉脣唇脩修脫脱脹胀腎肾腦脑腫肿腳脚腸肠膚肤膠胶膩腻膽胆膿脓臉脸臍脐臘腊臟脏臥卧臨临臺台與与興兴舉举舊旧舖铺舘馆艙舱艦舰艱艰艷艳茲兹荊荆莊庄莖茎莢荚華华菸烟萊莱萬万葉叶著着葦苇葯药葷荤蒐搜蒼苍蓆席蓋盖蓮莲蔔卜蔘参蔣蒋蔥葱蔭荫蕩荡蕪芜蕭萧薊蓟薑姜薔蔷薦荐薩萨薹苔藍蓝藝艺藥药藴蕴藹蔼蘆芦蘇苏蘊蕴蘋苹蘭兰蘿萝處处虛虚虜虏號号虧亏蛻蜕蝕蚀蝦虾蝨虱蝸蜗螞蚂螢萤蟄蛰蟬蝉蟲虫蟻蚁蠅蝇蠍蝎蠟蜡蠱蛊蠶蚕蠻蛮衆众衊蔑術术衕同衚胡衛卫衝冲衞卫衹只袷夹裏里補补裝装裡里製制複复褲裤襖袄襪袜襬摆襯衬襲袭覈核見见規规覓觅視视親亲覺觉覽览觀观觸触訂订訃讣計计訊讯討讨訓训訖讫託托記记訛讹訝讶訟讼訣诀訪访設设許许訴诉診诊註注証证詐诈評评詛诅詞词詠咏詢询詣诣試试詩诗詫诧詭诡話话該该詳详誅诛誇夸誌志認认誕诞誘诱語语誠诚誡诫誣诬誤误誦诵誨诲說说説说誰谁課课誹诽誼谊調调諄谆談谈請请諒谅論论諜谍諧谐諮咨諱讳諷讽諸诸諺谚諾诺謀谋謂谓謄誊謅诌謊谎謎谜謗谤謙谦講讲謝谢謠谣謡谣謬谬謹谨謾谩譁哗證证譏讥識识譚谭譜谱譟噪譭毁譯译議议譴谴護护譽誉讀读變变讒谗讓让讕谰讚赞谿溪豈岂豎竖豐丰豔艳豬猪貍狸貓猫貝贝貞贞負负財财貢贡貧贫貨货販贩貪贪貫贯責责貯贮貳贰貴贵貶贬買买貸贷費费貼贴貿贸賀贺賂赂賃赁賄贿資资賈贾賊贼賒赊賓宾賜赐賞赏賠赔賢贤賣卖賤贱賦赋質质賬账賭赌賴赖賺赚購购賽赛贅赘贈赠贊赞贍赡贏赢贓赃贖赎贛赣贜赃趕赶趙赵趨趋跡迹踐践踰逾踴踊蹟迹蹤踪躊踌躍跃躥蹿軀躯車车軋轧軌轨軍军軒轩軟软軸轴較较載载輓挽輔辅輕轻輛辆輝辉輥辊輩辈輪轮輯辑輸输輻辐輾辗輿舆轄辖轅辕轉转轍辙轎轿轟轰辦办辭辞辮辫辯辩農农迴回逕径這这連连週周進进遊游運运過过達达違违遙遥遜逊遞递遠远遡溯適适遲迟遶绕遷迁選选遺遗遼辽邁迈還还邊边邏逻郵邮鄉乡鄒邹鄖郧鄧邓鄭郑鄰邻鄲郸醖酝醜丑醞酝醣糖醫医醬酱釀酿釁衅釋释釐厘釘钉針针釣钓釦扣釩钒釺钎鈅钥鈉钠鈍钝鈎钩鈔钞鈕钮鈞钧鈡钟鈣钙鈴铃鈾铀鉀钾鉅巨鉆钻鉑铂鉗钳鉚铆鉛铅鉢钵鉤钩鉸铰鉻铬銀银銅铜銑铣銘铭銜衔銥铱銳锐銷销銹锈銻锑鋁铝鋅锌鋇钡鋒锋鋤锄鋪铺鋭锐鋸锯鋼钢錄录錐锥錘锤錠锭錢钱錦锦錨锚錫锡錯错録录錳锰錶表鍁锨鍊炼鍋锅鍍镀鍘铡鍛锻鍬锹鍵键鍺锗鍼针鍾钟鎂镁鎊镑鎌镰鎖锁鎚锤鎢钨鎬镐鎭镇鎮镇鎳镍鏇旋鏈链鏟铲鏡镜鏽锈鐐镣鐘钟鐮镰鐳镭鐵铁鑄铸鑑鉴鑒鉴鑰钥鑲镶鑷镊鑼锣鑽钻鑿凿長长門门閃闪閉闭開开閏闰閑闲閒闲間间閘闸閡阂閣阁閤合閥阀閨闺閩闽閱阅閲阅閹阉閻阎闆板闇暗闊阔闌阑闖闯關关闡阐闢辟陝陕陞升陣阵陰阴陳陈陸陆陽阳隊队階阶隕陨際际隨随險险隱隐隴陇隸隶隻只雖虽雙双雛雏雜杂雞鸡離离難难雲云電电霑沾霧雾靈灵靜静鞏巩鞦秋韆千韋韦韌韧韓韩韻韵響响頁页頂顶頃顷項项順顺須须頌颂預预頑顽頒颁頓顿頗颇領领頤颐頭头頰颊頸颈頹颓頻频頽颓顆颗題题額额顏颜顔颜願愿顛颠類类顧顾顫颤顯显顱颅顴颧風风颱台颳刮飄飘飛飞飢饥飯饭飲饮飼饲飽饱飾饰餃饺餅饼養养餌饵餒馁餓饿餘余餞饯餡馅館馆餬糊餵喂餾馏饅馒饋馈饑饥饒饶饞馋馬马馭驭馮冯馱驮馳驰馴驯駁驳駐驻駒驹駕驾駛驶駝驼駡骂駭骇駱骆駿骏騁骋騎骑騙骗騰腾騷骚騾骡驅驱驕骄驗验驚惊驟骤驢驴骯肮髒脏體体髮发鬆松鬍胡鬚须鬥斗鬧闹鬨哄鬱郁魚鱼魯鲁鮑鲍鮮鲜鯉鲤鯨鲸鰓鳃鱉鳖鱗鳞鳥鸟鳳凤鳴鸣鴉鸦鴕鸵鴛鸳鴦鸯鴨鸭鴻鸿鴿鸽鵑鹃鵝鹅鵬鹏鵰雕鵲鹊鶴鹤鷄鸡鷗鸥鷹鹰鹵卤鹹咸鹼碱鹽盐麗丽麥麦麪面麫面麯曲麴曲麵面麼么麽么黃黄點点黨党黴霉鼕冬齊齐齋斋齒齿齡龄齣出齧啮齲龋龍龙龐庞龔龚龜龟';
// Japanese shinjitai to the same simplified character (剣 = 劍 = 剑, 円 = 圓 = 圆, 桜 = 櫻 = 樱),
// so a name or word written the Japanese way meets its Chinese spelling. Characters that are
// also ordinary simplified Chinese are left alone.
const JP2S_PAIRS = '両两乗乘亀龟亜亚仏佛仮假伝传価价倹俭児儿円圆処处剣剑剤剂剰剩労劳効效勧劝勲勋単单厳严収收唖哑営营噛啮団团囲围図图圏圈圧压塁垒塩盐増增壊坏壌壤壱壹売卖変变奨奖嬢娘実实寛宽対对専专尭尧巌岩巣巢巻卷帯带帰归庁厅広广廃废弁辨弐贰弾弹従从徳德徴征応应恵惠悩恼悪恶懐怀戦战戯戏払拂抜拔択择拝拜拠据拡扩挿插捜搜掲揭掻搔揺摇摂摄撃击撹搅斉齐斎斋晩晚暁晓暦历曽曾栄荣桜樱桟栈検检楽乐様样権权歓欢歩步歯齿歳岁歴历毎每気气沢泽浄净浜滨涙泪渇渴済济渉涉渓溪満满焼烧犠牺猟猎獣兽畳叠痩瘦発发県县砕碎稲稻穂穗穏稳竜龙粋粹粛肃糸丝経经絵绘継继続续総总縁缘縄绳縦纵繊纤繍绣缶罐聴听脳脑臓脏艶艳芸艺荘庄蔵藏薬药蛍萤蝋蜡覇霸覚觉覧览観观訳译読读譲让豊丰賛赞転转軽轻辺边逓递遅迟酔醉醤酱醸酿釈释鉄铁銭钱鋳铸錬炼関关陥陷険险隠隐雑杂霊灵頴颖頼赖顕显駆驱騒骚験验髄髓髪发鴎鸥鶏鸡鹸碱麹曲麺面黒黑黙默齢龄';
let t2sMap = null;
function toSimplified(word) {
    if (!/[\u4E00-\u9FFF]/.test(word)) return word;
    if (!t2sMap) {
        t2sMap = new Map();
        for (const pairs of [T2S_PAIRS, JP2S_PAIRS]) for (let i = 0; i < pairs.length; i += 2) t2sMap.set(pairs[i], pairs[i + 1]);
    }
    let out = '';
    for (const ch of word) out += t2sMap.get(ch) || ch;
    return out;
}

// English word endings, kept light: rings = ring, studies = study, stopped = stop, making = make,
// and the common irregular past forms. Both the question and the memories go through it, so a
// rough stem is fine as long as it is the same on both sides.
const EN_IRREGULAR = { ran: 'run', hid: 'hide', hidden: 'hide', lent: 'lend', broke: 'break', broken: 'break', took: 'take', taken: 'take', gave: 'give', given: 'give', went: 'go', gone: 'go', saw: 'see', seen: 'see', told: 'tell', said: 'say', found: 'find', left: 'leave', met: 'meet', bought: 'buy', brought: 'bring', thought: 'think', felt: 'feel', kept: 'keep', lost: 'lose', made: 'make', stole: 'steal', stolen: 'steal', wore: 'wear', worn: 'wear', wrote: 'write', written: 'write', knew: 'know', known: 'know', fell: 'fall', fallen: 'fall', held: 'hold', fought: 'fight', caught: 'catch', taught: 'teach', sold: 'sell', sent: 'send', spent: 'spend', built: 'build', ate: 'eat', eaten: 'eat', drank: 'drink', swam: 'swim', sang: 'sing', began: 'begin', begun: 'begin', chose: 'choose', chosen: 'choose', forgot: 'forget', forgotten: 'forget', forgave: 'forgive', froze: 'freeze', frozen: 'freeze', hung: 'hang', rode: 'ride', rose: 'rise', shook: 'shake', slept: 'sleep', spoke: 'speak', spoken: 'speak', stood: 'stand', struck: 'strike', swore: 'swear', threw: 'throw', thrown: 'throw', woke: 'wake', won: 'win', children: 'child', men: 'man', women: 'woman', mice: 'mouse', feet: 'foot', teeth: 'tooth', knives: 'knife', wives: 'wife', lives: 'life', wolves: 'wolf' };
// v2.8.17: British and American spellings of one word (colour / color, realise / realize,
// centre / center) count as the same word.
function enVariant(w) {
    if (w.length < 6) return w;
    return w
        .replace(/our(s|ed|ing|ite|ites|able|ably)?$/, 'or$1')
        .replace(/(?<=[a-z]{3})is(e|es|ed|ing|ation|ations)$/, 'iz$1')
        .replace(/(?<=[a-z]{2})ys(e|es|ed|ing)$/, 'yz$1')
        .replace(/(?<=[a-z]{3})tre(s)?$/, 'ter$1');
}

function enStem(w) {
    if (!/^[a-z]+$/.test(w) || w.length < 4) return w;
    w = enVariant(w);
    if (EN_IRREGULAR[w]) w = EN_IRREGULAR[w];
    else if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
    else if (w.endsWith('ied') && w.length > 4) w = w.slice(0, -3) + 'y';
    else if (/(?:ss|ch|sh|x|z)es$/.test(w)) w = w.slice(0, -2);
    else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
    else if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
    else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
    if (/([bdfgklmnprtz])\1$/.test(w) && !/(?:ll|ss)$/.test(w)) w = w.slice(0, -1);
    if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
    return w;
}

// Kanji right before kana is a verb or adjective stem (隠した / 隠す -> 隠) or a name with a
// particle (蓮は -> 蓮): searchable on its own.
const JA_STEM_RE = /([\u4E00-\u9FFF]+)(?=[\u3040-\u309F])/g;

// Korean predicates change their ending, not their stem: 받았다, 받은, 받고, 받으며 all hold 받.
// Search research on Korean finds that a morphological analyzer beats plain n-grams; a full
// analyzer is too heavy for a browser extension, so the most common endings are taken off and
// the stem is kept as one more search word (the bigrams stay as they are).
const KO_ENDINGS = ['었었다', '았었다', '였었다', '했었다', '습니다', '었는데', '았는데', '였는데', '했는데', '었지만', '았지만', '했지만', '었으며', '았으며', '었다가', '았다가', '했다가', '었다', '았다', '였다', '했다', '겠다', '는다', '었고', '았고', '였고', '했고', '었던', '았던', '였던', '했던', '하던', '하는', '하고', '하며', '하면', '해서', '했어', '었어', '았어', '였어', '어서', '아서', '여서', '지만', '면서', '으며', '으면', '는데', '은데', '려고', '으러', '었', '았', '였', '했', '고', '며', '면', '던', '서'];

const KO_COMMON_STEMS = new Set(['있', '없', '하', '되', '됐', '이', '않', '같', '보', '봤', '주', '줬', '가', '갔', '오', '왔', '말', '알', '그렇', '그랬', '어떻', '싶', '들', '나', '난', '했', '했었', '그']);

function koPredicateStem(word) {
    return koPredicateStems(word)[0] || '';
}

// Hangul syllable parts: initial, vowel, final (0 = none).
const koSplit = (ch) => { const c = ch.codePointAt(0) - 0xAC00; return [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28]; };
const koJoin = (i, v, f) => String.fromCodePoint(0xAC00 + i * 588 + v * 28 + f);
const KO_F = { d: 7, l: 8, b: 17, s: 19, ss: 20 };
const KO_V = { a: 0, ae: 1, eo: 4, yeo: 6, o: 8, wa: 9, wae: 10, oe: 11, u: 13, wo: 14, eu: 18, i: 20 };

// Irregular verbs change the stem itself, in fixed patterns (표준국어대사전 활용 규칙):
// ㄷ 걷다 -> 걸어, ㅂ 돕다 -> 도와 / 춥다 -> 추워, ㅅ 짓다 -> 지어, 르 모르다 -> 몰라,
// 으 쓰다 -> 써, and the past tense folded into the vowel (갔다, 봤다, 줬다, 졌다, 됐다).
// Without a dictionary the stem cannot be known for sure, so every stem the pattern allows is
// kept; the question and the memories get the same candidates, so they still meet.
function koPredicateStems(word) {
    if (!HANGUL_WORD_RE.test(word) || word.length < 2) return [];
    let rest = '';
    let removed = '';
    for (const e of KO_ENDINGS) {
        if (word.length > e.length && word.endsWith(e)) { rest = word.slice(0, -e.length); removed = e; break; }
    }
    // 갔다, 봤고, 몰랐지만: a short ending after a syllable that carries the past tense.
    if (!rest) {
        const m = word.match(/^(.+)(다|고|지|서|도|는데|지만)$/);
        if (m && koSplit(m[1].slice(-1))[2] === KO_F.ss) { rest = m[1]; removed = m[2]; }
    }
    if (!rest) return [];
    const out = [rest];
    const lastOf = (t) => koSplit(t.slice(-1));
    let [i, v, f] = lastOf(rest);
    let contracted = false;
    if (f === KO_F.ss) {
        contracted = true;
        // 갔 -> 가, 왔 -> 와 / 오, 줬 -> 줘 / 주, 졌 -> 져 / 지, 됐 -> 돼 / 되, 했 -> 하.
        const open = rest.slice(0, -1) + koJoin(i, v, 0);
        out.push(open);
        const back = { [KO_V.wa]: KO_V.o, [KO_V.wo]: KO_V.u, [KO_V.yeo]: KO_V.i, [KO_V.wae]: KO_V.oe }[v];
        if (back !== undefined) out.push(rest.slice(0, -1) + koJoin(i, back, 0));
        if (i === 18 && v === KO_V.ae) out.push(rest.slice(0, -1) + '하');
        rest = open;
        f = 0;
        removed = '어' + removed;
    }
    const prev = rest.length >= 2 ? rest.slice(-2, -1) : '';
    const vowelEnding = /^[어아었았으은을]/.test(removed);
    // ㅂ: 도와 -> 돕, 추워 -> 춥, 고마워 -> 고맙.
    if (prev && i === 11 && (v === KO_V.wa || v === KO_V.wo) && f === 0) {
        const [pi, pv, pf] = koSplit(prev);
        if (pf === 0) out.push(rest.slice(0, -2) + koJoin(pi, pv, KO_F.b));
    }
    // 르: 몰라 -> 모르, 불러 -> 부르.
    if (prev && i === 5 && (v === KO_V.a || v === KO_V.eo) && f === 0) {
        const [pi, pv, pf] = koSplit(prev);
        if (pf === KO_F.l) out.push(rest.slice(0, -2) + koJoin(pi, pv, 0) + '르');
    }
    // 으: 써 -> 쓰, 바빠 -> 바쁘, 아파 -> 아프.
    if (f === 0 && (v === KO_V.eo || v === KO_V.a) && i !== 11) out.push(rest.slice(0, -1) + koJoin(i, KO_V.eu, 0));
    if (vowelEnding) {
        // ㄷ: 걸어 / 걸었다 -> 걷, 들었다 -> 듣, 물었다 -> 묻.
        if (f === KO_F.l) out.push(rest.slice(0, -1) + koJoin(i, v, KO_F.d));
        // ㅅ: 지어 -> 짓, 나아 -> 낫, 부어 -> 붓.
        if (!contracted && f === 0 && [KO_V.i, KO_V.a, KO_V.u].includes(v)) out.push(rest.slice(0, -1) + koJoin(i, v, KO_F.s));
    }
    // Verbs in nearly every line (있다, 없다, 하다, 되다 ...) are not worth a search word.
    return [...new Set(out)].filter(x => x && x !== word && !KO_COMMON_STEMS.has(x));
}

// Chinese: research on Chinese retrieval finds words combined with single characters better
// than either alone. Bigrams stand in for words; single characters are added here, minus the
// function characters found in almost every sentence.
const ZH_STOP_CHARS = new Set([...'的了是在我你他她它们这那就也都和与而及之其不没有个上下来去说道着过把被让给对向从到为以于很太又还再吗呢吧啊么哪里什谁怎样何']);

// Japanese writes one word several ways (表記ゆれ): リンゴ / りんご, コンピューター / コンピュータ,
// ヴァイオリン / バイオリン. Folding katakana to hiragana and dropping the long-vowel mark makes
// these one word for search, the same on both sides.
const JA_FOLD = { 'ゔぁ': 'ば', 'ゔぃ': 'び', 'ゔ': 'ぶ', 'ゔぇ': 'べ', 'ゔぉ': 'ぼ' };
function foldKana(word) {
    let out = '';
    for (const ch of word) {
        const c = ch.codePointAt(0);
        out += c >= 0x30A1 && c <= 0x30F6 ? String.fromCodePoint(c - 0x60) : ch;
    }
    return out.replace(/ー/g, '').replace(/ゔ[ぁぃぇぉ]?/g, m => JA_FOLD[m] || 'ぶ');
}

// v2.8.17: verbs and adjectives written in hiragana only (たべた / たべます / たべない) have no
// kanji stem to find them by; their endings are taken off so the forms meet. Longest first.
const JA_KANA_ENDINGS = ['ませんでした', 'なかった', 'たかった', 'ました', 'ません', 'ないで', 'られる', 'させる', 'ます', 'ない', 'たい', 'れる', 'せる', 'った', 'って', 'んだ', 'んで', 'いた', 'いて', 'した', 'して', 'る', 'た', 'て'];
function jaKanaStem(word) {
    if (!/^[\u3041-\u3096]{3,}$/.test(word)) return '';
    for (const e of JA_KANA_ENDINGS) {
        if (word.endsWith(e) && word.length - e.length >= 2) return word.slice(0, -e.length);
    }
    return '';
}

function tokenize(text) {
    const tokens = [];
    const words = String(text || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    for (let word of words) {
        if (CJK_RE.test(word)) {
            word = toSimplified(word);
            const kana = /[\u3041-\u30FA]/.test(word);
            const hiraOnly = /^[\u3041-\u3096]+$/.test(word);
            if (kana) word = foldKana(word);
            if (hiraOnly) { const st = jaKanaStem(word); if (st) tokens.push(st); }
            // Character bigrams make Korean particles and unspaced Japanese/Chinese searchable.
            if (word.length <= 2) tokens.push(word);
            const stem = koStem(word);
            if (stem) tokens.push(stem);
            for (const pred of koPredicateStems(stem || word)) if (pred !== stem) tokens.push(pred);
            for (let i = 0; i < word.length - 1; i++) tokens.push(word.slice(i, i + 2));
            if (!kana && !/[\uAC00-\uD7AF]/.test(word)) {
                for (const ch of word) if (!ZH_STOP_CHARS.has(ch) && /[\u4E00-\u9FFF]/.test(ch) && word.length > 2) tokens.push(ch);
            }
            if (/[\u3040-\u309F]/.test(word)) for (const m of word.matchAll(JA_STEM_RE)) if (m[1].length <= 2 && m[1] !== word) tokens.push(m[1]);
        } else if (word.length >= 2 && !STOPWORDS.has(word)) {
            tokens.push(enStem(word));
        }
    }
    return tokens;
}

const tokenCache = new Map();

function docTokens(item) {
    let cached = tokenCache.get(item.hash);
    if (!cached) {
        const tokens = tokenize(item.text);
        const tf = new Map();
        for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
        cached = { tf, length: tokens.length };
        tokenCache.set(item.hash, cached);
        if (tokenCache.size > 20000) tokenCache.clear();
    }
    return cached;
}

function bm25Search(corpus, query, limit) {
    let queryTokens = [...new Set(tokenize(query))];
    const meaningful = queryTokens.filter(t => !KO_FILLER.has(t));
    if (meaningful.length) queryTokens = meaningful;
    if (!queryTokens.length || !corpus.length) return [];
    const docs = corpus.map(item => ({ item, ...docTokens(item) }));
    const avg = docs.reduce((sum, d) => sum + d.length, 0) / docs.length || 1;
    const df = new Map();
    for (const t of queryTokens) df.set(t, docs.filter(d => d.tf.has(t)).length);
    const k1 = 1.2;
    const b = 0.75;
    const n = docs.length;
    const scored = [];
    for (const d of docs) {
        let score = 0;
        let hits = 0;
        for (const t of queryTokens) {
            const f = d.tf.get(t);
            if (!f) continue;
            hits++;
            const idf = Math.log(1 + (n - df.get(t) + 0.5) / (df.get(t) + 0.5));
            score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.length / avg));
        }
        if (score > 0) scored.push({ item: d.item, score, hits });
    }
    scored.sort((a, b2) => b2.score - a.score);
    // A long query matches almost everything a little. Keep what matches clearly: at least a
    // quarter of the best score, and two different words when the query has several.
    const top = scored[0]?.score || 0;
    // Chinese and Japanese questions split into many overlapping pieces, so "two words" is only
    // asked for when some result does match two; otherwise the one clear match still counts.
    const needHits = queryTokens.length >= 4 && scored.some(x => x.hits >= 2) ? 2 : 1;
    return scored.filter(x => x.score >= top * 0.25 && x.hits >= needHits).slice(0, limit).map(x => x.item);
}

// ---------------------------------------------------------------- vector store (ST /api/vector)

const UNSUPPORTED_EMBED = new Set(['webllm', 'koboldcpp']);

// ST's vector settings default to text-embedding-005, which only exists on Vertex AI.
// AI Studio rejects it (and the retired text-embedding-004 / embedding-001), so those
// requests fail every time. Map them to the model each service actually serves.
const AI_STUDIO_RETIRED = new Set(['', 'text-embedding-005', 'text-embedding-004', 'embedding-001', 'textembedding-gecko']);

function googleEmbedModel(source, model) {
    const m = String(model || '').trim().replace(/^models\//, '');
    if (source === 'palm') return AI_STUDIO_RETIRED.has(m) ? 'gemini-embedding-001' : m;
    return m || 'text-embedding-005';
}

// Vertex serves gemini-embedding-* one text per request; ST's server batches 10 texts
// per call, so those inserts must be sent one item at a time.
function insertBatchSize(body) {
    if (body.source === 'vertexai' && /^gemini-embedding/.test(body.model || '')) return 1;
    if (body.source === 'palm' || body.source === 'vertexai') return 10;
    if (body.source === 'voyage') return 32;
    if (body.source === 'vertex_relay') return /^gemini-embedding/.test(body.model || '') ? 1 : 10;
    return 50;
}

function isRemoteEmbed(source) {
    return !['transformers', 'ollama', 'llamacpp', 'vllm', 'extras'].includes(source);
}

const EMBED_LABEL = (source) => EMBED_SOURCES[source] || source;

function vectorHint(body, status) {
    const src = body?.source;
    const model = body?.model ? ` (${body.model})` : '';
    if (status === 400) return '요청 형식이 맞지 않았어요. 임베딩 소스와 모델 이름을 확인해주세요.';
    if (status === 404) return 'SillyTavern에 벡터 기능이 없어요. ST를 최신 버전으로 업데이트해주세요.';
    if (status === 401 || status === 403) return 'ST에 다시 로그인하거나 페이지를 새로고침해주세요.';
    switch (src) {
        case 'palm': return `Google AI Studio${model} 임베딩이 실패했어요. ① ST의 API 연결 → Chat Completion → Google AI Studio에 키가 저장돼 있는지 ② 무료 키라면 분당·하루 한도를 넘었을 수 있어요(잠시 뒤 자동으로 이어서 색인해요).`;
        case 'vertexai': return `Vertex AI${model} 임베딩이 실패했어요. ST의 API 연결 → Vertex AI에서 인증(Express 키 또는 서비스 계정), 지역, 프로젝트 ID가 맞는지 확인해주세요. 지역은 us-central1을 추천해요.`;
        case 'voyage': return voyageHint(model);
        case 'vertex_relay': return relayHint(model);
        case 'transformers': return '로컬 임베딩 모델을 처음 내려받는 중이거나 실패했어요. ST 서버 콘솔을 확인하고 잠시 뒤 다시 시도해주세요.';
        case 'ollama': case 'llamacpp': case 'vllm': return `${EMBED_LABEL(src)} 서버가 켜져 있는지, 주소와 임베딩 모델 이름${model}이 맞는지 확인해주세요.`;
        default: return `${EMBED_LABEL(src)}${model} 임베딩이 실패했어요. ST의 API 연결 화면에 그 서비스 키가 저장돼 있는지, 모델 이름이 맞는지 확인해주세요.`;
    }
}

// v2.8.40: an index is a chat's own. One made before is kept under the bare chat name and goes on
// being used, so nobody pays for indexing again. When it turns out to hold nothing of this chat
// (it is new here, or another character's chat of the same name), the chat starts its own.
const INDEX_KEY = 'lm_index';

function collectionId() {
    const mark = chatMark();
    return `longmem_${hashString(String(ctx().chatMetadata?.[INDEX_KEY] === mark ? mark : chatName(mark)))}`;
}

function ownCollection(corpus, saved) {
    const c = ctx();
    const mark = chatMark();
    if (!mark || chatName(mark) === mark || c.chatMetadata[INDEX_KEY] === mark || !corpus.length || corpus.some(x => saved.has(x.hash))) return false;
    c.chatMetadata[INDEX_KEY] = mark;
    c.saveMetadataDebounced?.();
    return true;
}

// ST's vector settings default to "Local (Transformers)" even for people who never turned
// Vector Storage on. That loads an ONNX model inside the SillyTavern server; on phones
// (Termux) and small machines it can take the whole server down. So the local model is only
// used when someone actually chose it, a phone must confirm once, and a crash while it was
// loading turns it off until the embedding settings change.
const LOCAL_EMBED_PENDING = 'lm_local_embed_pending';

function resolvedEmbedSource() {
    const s = getSettings();
    const vs = ctx().extensionSettings?.vectors || {};
    return s.embedSource === 'inherit' ? (vs.source || 'transformers') : s.embedSource;
}

function embedSignature() {
    const vs = ctx().extensionSettings?.vectors || {};
    return `${getSettings().embedSource}|${vs.source || ''}`;
}

const isPhone = () => /Android|iPhone|iPad|Mobile/i.test(globalThis.navigator?.userAgent || '');

function localEmbedBlock() {
    if (resolvedEmbedSource() !== 'transformers') return '';
    const s = getSettings();
    const vs = ctx().extensionSettings?.vectors || {};
    if (s.localEmbedCrashed && s.localEmbedCrashed === embedSignature()) return 'crashed';
    if (s.embedSource === 'inherit' && !vs.enabled_chats && !vs.enabled_files) return 'unchosen';
    if (isPhone() && !s.localEmbedPhoneOk) return 'phone';
    return '';
}

const LOCAL_BLOCK_TEXT = {
    unchosen: '의미 검색은 임베딩 소스를 고르면 켜져요 (지금은 키워드 검색). ST 기본값인 로컬 임베딩은 서버를 멈추게 할 수 있어 자동으로 쓰지 않아요',
    phone: '휴대폰에서는 로컬 임베딩이 실리태번을 끌 수 있어 쉬고 있어요 (지금은 키워드 검색). 회상 탭의 임베딩 테스트로 켜거나 다른 임베딩 소스를 골라 주세요',
    crashed: '지난번 로컬 임베딩을 불러오다 실리태번이 꺼진 것 같아 쉬고 있어요 (지금은 키워드 검색). 임베딩 소스를 바꾸거나 임베딩 테스트로 다시 켜요',
};

function denseAllowed() {
    return getSettings().vectorEnabled && !localEmbedBlock();
}

function checkLocalEmbedCrash() {
    let pending = null;
    try { pending = localStorage.getItem(LOCAL_EMBED_PENDING); localStorage.removeItem(LOCAL_EMBED_PENDING); } catch { /* storage unavailable */ }
    if (!pending) return;
    const s = getSettings();
    s.localEmbedCrashed = pending;
    ctx().saveSettingsDebounced();
    logActivity('index', '로컬 임베딩을 불러오던 중 실리태번이 다시 시작됐어요. 로컬 임베딩을 쉬고 키워드 검색으로 찾아요.', 'warn');
    toastr.warning('로컬 임베딩 모델(transformers.js)을 불러오다 실리태번이 꺼진 것 같아요. 다시 꺼지지 않게 로컬 임베딩을 쉬고 키워드 검색으로 회상해요. 의미 검색을 쓰려면 설정 → 회상에서 임베딩 소스를 Google AI Studio 같은 API로 바꿔 주세요.', APP_NAME, { timeOut: 20000 });
}

function vectorBody(extra = {}) {
    const s = getSettings();
    const c = ctx();
    const vs = c.extensionSettings.vectors || {};
    const source = resolvedEmbedSource();
    if (UNSUPPORTED_EMBED.has(source)) throw new Error(`${source} 임베딩은 지원하지 않습니다. 다른 임베딩 소스를 선택해 주세요.`);
    const override = s.embedModel.trim();
    const body = { ...extra, source };
    const modelKeys = {
        openai: 'openai_model',
        togetherai: 'togetherai_model',
        electronhub: 'electronhub_model',
        openrouter: 'openrouter_model',
        cohere: 'cohere_model',
        ollama: 'ollama_model',
        vllm: 'vllm_model',
        palm: 'google_model',
        vertexai: 'google_model',
        chutes: 'chutes_model',
        nanogpt: 'nanogpt_model',
        siliconflow: 'siliconflow_model',
        workers_ai: 'workers_ai_model',
    };
    if (modelKeys[source]) body.model = override || vs[modelKeys[source]] || undefined;
    if (source === 'palm' || source === 'vertexai') body.model = googleEmbedModel(source, body.model);
    if (source === 'voyage') body.model = override || VOYAGE_DEFAULT_MODEL;
    if (source === 'vertex_relay') body.model = override.replace(/^models\//, '') || RELAY_DEFAULT_MODEL;
    if (['ollama', 'llamacpp', 'vllm'].includes(source)) {
        body.apiUrl = s.embedApiUrl.trim()
            || (vs.use_alt_endpoint ? vs.alt_endpoint_url : c.textCompletionSettings?.server_urls?.[source]);
        if (source === 'ollama') body.keep = !!vs.ollama_keep;
    }
    const oai = c.chatCompletionSettings || {};
    if (source === 'palm') body.api = 'makersuite';
    if (source === 'vertexai') {
        body.api = 'vertexai';
        body.vertexai_auth_mode = oai.vertexai_auth_mode;
        body.vertexai_region = oai.vertexai_region;
        body.vertexai_express_project_id = oai.vertexai_express_project_id;
    }
    if (source === 'siliconflow') body.siliconflow_endpoint = oai.siliconflow_endpoint;
    if (source === 'workers_ai') {
        body.model = body.model || '@cf/baai/bge-m3';
        body.workers_ai_account_id = oai.workers_ai_account_id;
    }
    if (source === 'extras') {
        body.extrasUrl = c.extensionSettings.apiUrl;
        body.extrasKey = c.extensionSettings.apiKey;
    }
    return body;
}

// ---------------------------------------------------------------- Voyage AI embeddings
// SillyTavern's vector store has no Voyage source. Its "webllm" source stores vectors the
// browser computed itself (body.embeddings: text -> vector), so the extension asks Voyage for
// the vectors and hands them to ST under that source. The model name is kept as the index's
// folder name (voyage_<model>), so a Voyage index never mixes with another model's vectors.
const VOYAGE_DEFAULT_MODEL = 'voyage-3.5';
const VOYAGE_DEFAULT_URL = 'https://api.voyageai.com/v1';
// Voyage's API may refuse browser requests (CORS). Then the call goes through ST's own CORS
// proxy (config.yaml: enableCorsProxy: true). Which route worked is remembered for the session.
let voyageRoute = 'direct';

class VoyageError extends Error {
    constructor(message, status = 0, kind = '') {
        super(message);
        this.status = status;
        this.kind = kind;
    }
}

function voyageBaseUrl() {
    const url = String(getSettings().embedApiUrl || '').trim().replace(/\/+$/, '');
    return (url || VOYAGE_DEFAULT_URL).replace(/\/embeddings$/, '');
}

function voyageHint(model = '') {
    return `Voyage AI${model} 임베딩이 실패했어요. ① 설정 → 회상 → 임베딩의 "Voyage API 키"가 맞는지 ② 무료 한도(분당 요청 수)를 넘지 않았는지 확인해주세요. 브라우저가 Voyage에 직접 연결하지 못하면 SillyTavern의 config.yaml에서 enableCorsProxy: true로 바꾸고 ST를 다시 켜 주세요.`;
}

async function voyageFetch(route, url, key, payload, signal) {
    const target = route === 'proxy' ? `/proxy/${url}` : url;
    const headers = route === 'proxy' ? { ...ctx().getRequestHeaders() } : { 'Content-Type': 'application/json' };
    headers['Content-Type'] = 'application/json';
    headers.Authorization = `Bearer ${key}`;
    return fetch(target, { method: 'POST', headers, body: JSON.stringify(payload), signal });
}

// texts -> vectors, in the same order. inputType is 'query' for searches, 'document' for the index.
async function voyageEmbed(texts, model, inputType, signal = null) {
    const key = String(getSettings().voyageApiKey || '').trim();
    if (!key) throw new VoyageError('Voyage API 키가 없어요. 설정 → 회상 → 임베딩에 키를 넣어 주세요.', 401, 'nokey');
    const url = `${voyageBaseUrl()}/embeddings`;
    const payload = { input: texts, model, input_type: inputType, truncation: true };
    let response;
    let viaProxy = voyageRoute === 'proxy';
    try {
        response = await voyageFetch(voyageRoute, url, key, payload, signal);
    } catch (err) {
        if (signal?.aborted) throw err;
        if (viaProxy) throw new VoyageError('ST의 CORS 프록시로 Voyage에 연결하지 못했어요.', 0);
        // A blocked cross-origin request fails without a status: try ST's proxy once.
        viaProxy = true;
        try {
            response = await voyageFetch('proxy', url, key, payload, signal);
        } catch (err2) {
            if (signal?.aborted) throw err2;
            throw new VoyageError('Voyage에 연결하지 못했어요 (브라우저가 직접 연결을 막았고 ST 프록시도 응답하지 않았어요).', 0);
        }
        if (response.ok) voyageRoute = 'proxy';
    }
    if (!response.ok) {
        let detail = '';
        try { detail = String((await response.clone().json())?.detail || ''); } catch { /* not JSON */ }
        // ST answers /proxy/ with 404 (or 403) when enableCorsProxy is off.
        const proxyOff = viaProxy && !detail && (response.status === 404 || response.status === 403);
        throw new VoyageError(`Voyage 임베딩 실패 (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}${proxyOff ? ' · ST의 CORS 프록시(enableCorsProxy)가 꺼져 있어요' : ''}`, proxyOff ? 400 : response.status);
    }
    const json = await response.json();
    const data = Array.isArray(json?.data) ? [...json.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0)) : [];
    if (data.length !== texts.length || data.some(d => !Array.isArray(d?.embedding))) {
        throw new VoyageError('Voyage가 임베딩을 돌려주지 않았어요.', 502);
    }
    return data.map(d => d.embedding);
}

// Turns a request meant for a "voyage" source into the webllm request ST understands,
// fetching the vectors first. Purge needs no source; list and delete need only the index name.
async function voyageWireBody(path, body, signal) {
    const model = String(body.model || VOYAGE_DEFAULT_MODEL);
    const wire = { ...body, source: 'webllm', model: `voyage_${model}` };
    if (path === 'insert') {
        const texts = (body.items || []).map(x => x.text);
        const vectors = texts.length ? await voyageEmbed(texts, model, 'document', signal) : [];
        wire.embeddings = Object.fromEntries(texts.map((text, i) => [text, vectors[i]]));
    } else if (path === 'query') {
        const [vector] = await voyageEmbed([String(body.searchText || '')], model, 'query', signal);
        wire.embeddings = { [String(body.searchText || '')]: vector };
    }
    return wire;
}

// ---------------------------------------------------------------- Vertex AI through a Cloudflare relay
// DreamLand's relays pass Vertex AI calls on from a chosen region: https://<relay>/<region>/<RELAY_KEY>/v1/...
// Cloudflare (enam…, listed by /health), Vercel (iad1… — /health gives only its own colo), Supabase
// (us-east-1…, listed by /health, under /functions/v1/<name>) and the local PC relay (no region
// part at all: /<RELAY_KEY>/v1/...) all take this path. Their OpenAI-style /v1 path has
// no embeddings, and the pass-through path adds no Google key, so the browser sends its own
// (service account JSON or Express API key). On 429 the next region is tried, in the order the
// worker's /health lists. Vectors are stored like Voyage's (webllm, folder vertexrelay_<model>).
const RELAY_DEFAULT_MODEL = 'text-multilingual-embedding-002';
const RELAY_LOCATION = 'us-central1';
const RELAY_REGIONS = ['enam', 'wnam', 'weur', 'eeur', 'sam', 'oc', 'apac'];
const RELAY_HINTS = new Set([...RELAY_REGIONS, 'apac-ne', 'apac-se', 'afr', 'me']);
const RELAY_VERCEL = ['iad1', 'cle1', 'pdx1', 'sfo1', 'fra1', 'lhr1'];
const relayRegionName = r => RELAY_HINTS.has(r) || /^[a-z]{2}-[a-z]+-\d$/.test(r);
const relayState = { base: '', regions: null, start: 0, token: null };

class RelayError extends Error {
    constructor(message, status = 0, kind = '') {
        super(message);
        this.status = status;
        this.kind = kind;
    }
}

function relayHint(model = '') {
    return `Vertex AI 중계${model} 임베딩이 실패했어요. ① 중계 주소(…workers.dev · …vercel.app · …supabase.co/functions/v1/relay)와 RELAY_KEY가 맞는지 ② 구글 키 칸에 서비스 계정 JSON 통째로나 Vertex Express 키가 들어 있는지 ③ 브라우저에서 …workers.dev/health 가 열리는지 확인해주세요.`;
}

// Whatever the user pasted (…workers.dev/v1, /health, /enam/<key>) comes down to the relay's origin,
// keeping Supabase's /functions/v1/<name> in front.
function relayBase() {
    let url = String(getSettings().relayUrl || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
        const u = new URL(url);
        const fn = u.pathname.match(/^\/functions\/v1\/([^/]+)/);
        return fn ? `${u.origin}/functions/v1/${fn[1]}` : u.origin;
    } catch { return ''; }
}

// Region parts to put in front of /<RELAY_KEY>. '' means none (the local PC relay).
function relayGuessRegions(base, health) {
    const list = Array.isArray(health?.regions) ? health.regions.filter(relayRegionName) : [];
    if (list.length) return list;
    if (RELAY_VERCEL.includes(health?.colo) || /\.vercel\.app$/i.test(new URL(base).hostname)) return RELAY_VERCEL;
    if (health?.ok || /\/functions\/v1\//.test(base) || /^(localhost|127\.|10\.|192\.168\.|\[?::1)/.test(new URL(base).hostname)) return [''];
    return RELAY_REGIONS;
}

async function relayRegions(base, signal) {
    if (relayState.base === base && relayState.regions) return relayState.regions;
    let health = null;
    try {
        const response = await fetch(`${base}/health`, { signal });
        health = response.ok ? await response.json() : null;
    } catch (err) {
        if (signal?.aborted) throw err;
    }
    const regions = relayGuessRegions(base, health);
    Object.assign(relayState, { base, regions, start: 0 });
    return regions;
}

function relayCredential() {
    const raw = String(getSettings().relayGoogleKey || '').trim();
    if (!raw) throw new RelayError('구글 키가 없어요. 설정 → 회상 → 임베딩의 "중계용 구글 키"에 서비스 계정 JSON 통째로나 Vertex Express 키를 넣어 주세요.', 401, 'nokey');
    if (!raw.startsWith('{')) return { key: raw };
    let sa;
    try { sa = JSON.parse(raw); } catch { throw new RelayError('서비스 계정 JSON이 깨졌어요. 파일 내용을 처음 { 부터 끝 } 까지 통째로 붙여 넣어 주세요.', 400, 'badjson'); }
    if (!sa?.client_email || !sa?.private_key || !sa?.project_id) throw new RelayError('서비스 계정 JSON에 client_email · private_key · project_id 가 없어요.', 400, 'badjson');
    return { sa };
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---- RS256 without crypto.subtle (plain http). SHA-256 (FIPS 180-4), a PKCS#8 reader and
// RSASSA-PKCS1-v1_5 with BigInt and the CRT. Signing is deterministic, so the result is the
// same signature crypto.subtle would make (checked in tests/relay.test.js).
const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

function sha256Plain(bytes) {
    const len = bytes.length;
    const total = Math.ceil((len + 9) / 64) * 64;
    const m = new Uint8Array(total);
    m.set(bytes);
    m[len] = 0x80;
    const view = new DataView(m.buffer);
    view.setUint32(total - 8, Math.floor(len / 0x20000000));
    view.setUint32(total - 4, (len << 3) >>> 0);
    const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const w = new Uint32Array(64);
    const rot = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < total; off += 64) {
        for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
        for (let i = 16; i < 64; i++) {
            const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
            const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let [a, b, c, d, e, f, g, hh] = h;
        for (let i = 0; i < 64; i++) {
            const t1 = (hh + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + SHA256_K[i] + w[i]) >>> 0;
            const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
            hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
        }
        h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
    }
    const out = new Uint8Array(32);
    const ov = new DataView(out.buffer);
    h.forEach((x, i) => ov.setUint32(i * 4, x));
    return out;
}

// Reads one DER element at pos: { tag, start, end } (start..end is the content).
function derAt(buf, pos) {
    const tag = buf[pos];
    let len = buf[pos + 1];
    let start = pos + 2;
    if (len & 0x80) {
        const n = len & 0x7f;
        len = 0;
        for (let i = 0; i < n; i++) len = len * 256 + buf[start + i];
        start += n;
    }
    if (start + len > buf.length) throw new Error('bad DER');
    return { tag, start, end: start + len };
}

const bytesToBig = (b) => b.reduce((n, x) => (n << 8n) | BigInt(x), 0n);

function modPow(base, exp, mod) {
    let result = 1n;
    base %= mod;
    while (exp > 0n) {
        if (exp & 1n) result = (result * base) % mod;
        base = (base * base) % mod;
        exp >>= 1n;
    }
    return result;
}

function rs256SignPlain(pkcs8, data) {
    // PrivateKeyInfo ::= SEQUENCE { version, algorithm, OCTET STRING { RSAPrivateKey } }
    const outer = derAt(pkcs8, 0);
    let pos = outer.start;
    for (let i = 0; i < 2; i++) pos = derAt(pkcs8, pos).end;
    const oct = derAt(pkcs8, pos);
    if (outer.tag !== 0x30 || oct.tag !== 0x04) throw new Error('not PKCS#8');
    const rsa = pkcs8.subarray(oct.start, oct.end);
    const seq = derAt(rsa, 0);
    const ints = [];
    for (let p = seq.start; p < seq.end && ints.length < 9;) {
        const el = derAt(rsa, p);
        if (el.tag !== 0x02) throw new Error('bad RSA key');
        ints.push(rsa.subarray(el.start, el.end));
        p = el.end;
    }
    const [, nB, , , pB, qB, dpB, dqB, qiB] = ints;
    const n = bytesToBig(nB), p = bytesToBig(pB), q = bytesToBig(qB);
    const k = Math.ceil(n.toString(16).length / 2);
    // EMSA-PKCS1-v1_5 with the SHA-256 DigestInfo prefix
    const prefix = [0x30, 0x31, 0x30, 0x0d, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, 0x05, 0x00, 0x04, 0x20];
    const t = [...prefix, ...sha256Plain(data)];
    const em = new Uint8Array(k).fill(0xff);
    em[0] = 0; em[1] = 1; em[k - t.length - 1] = 0;
    em.set(t, k - t.length);
    const m = bytesToBig(em);
    const m1 = modPow(m, bytesToBig(dpB), p);
    const m2 = modPow(m, bytesToBig(dqB), q);
    const h = (bytesToBig(qiB) * (((m1 - m2) % p + p) % p)) % p;
    const s = m2 + h * q;
    const hex = s.toString(16).padStart(k * 2, '0');
    return Uint8Array.from(hex.match(/../g), x => parseInt(x, 16));
}

// Service account -> access token, signed in the browser and kept until a minute before it expires.
async function relayAccessToken(sa, signal) {
    const hit = relayState.token;
    if (hit && hit.email === sa.client_email && hit.exp - Date.now() > 60000) return hit.token;
    const enc = new TextEncoder();
    const now = Math.floor(Date.now() / 1000);
    const aud = sa.token_uri || 'https://oauth2.googleapis.com/token';
    const head = b64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
    const claim = b64url(enc.encode(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud, iat: now, exp: now + 3600 })));
    let der;
    try {
        const pem = String(sa.private_key).replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
        der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
    } catch {
        throw new RelayError('서비스 계정 JSON의 private_key를 읽지 못했어요. 파일을 다시 통째로 붙여 넣어 주세요.', 400, 'badjson');
    }
    const data = enc.encode(`${head}.${claim}`);
    let sigBytes;
    try {
        // Browsers turn crypto.subtle off on plain http (e.g. ST opened as http://192.168…),
        // so there the same RS256 signature is made in plain JS.
        if (globalThis.crypto?.subtle) {
            const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
            sigBytes = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, data);
        } else {
            sigBytes = rs256SignPlain(der, data);
        }
    } catch {
        throw new RelayError('서비스 계정 JSON의 private_key를 읽지 못했어요. 파일을 다시 통째로 붙여 넣어 주세요.', 400, 'badjson');
    }
    const sig = b64url(sigBytes);
    let response;
    try {
        response = await fetch(aud, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${head}.${claim}.${sig}`,
            signal,
        });
    } catch (err) {
        if (signal?.aborted) throw err;
        throw new RelayError('구글 로그인 서버(oauth2.googleapis.com)에 연결하지 못했어요.', 0);
    }
    const json = await response.json().catch(() => ({}));
    if (!response.ok || !json.access_token) {
        throw new RelayError(`서비스 계정으로 구글에 로그인하지 못했어요: ${String(json.error_description || json.error || response.status).slice(0, 200)}`, 401, 'auth');
    }
    relayState.token = { email: sa.client_email, token: json.access_token, exp: Date.now() + (json.expires_in || 3600) * 1000 };
    return json.access_token;
}

// A slow answer arrives as 200 + spaces + the real body, so the status is read from the body too.
function relayOutcome(status, text) {
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const errObj = (Array.isArray(json) ? json[0] : json)?.error;
    if (status >= 200 && status < 300 && !errObj) return { ok: true, json };
    const code = Number(errObj?.code) || (status >= 200 && status < 300 ? 500 : status);
    const message = typeof errObj === 'string' ? errObj : String(errObj?.message || text || '').trim().slice(0, 300);
    const busy = code === 429 || code === 503 || /RESOURCE_EXHAUSTED|UNAVAILABLE/.test(String(errObj?.status || ''));
    return { ok: false, code: busy && code !== 503 ? 429 : code, busy, message, relayForbidden: errObj === 'forbidden' };
}

// texts -> vectors, in the same order. inputType is 'query' for searches, 'document' for the index.
async function relayEmbed(texts, model, inputType, signal = null) {
    const base = relayBase();
    if (!base) throw new RelayError('중계 주소가 없어요. 설정 → 회상 → 임베딩의 "중계 주소"에 채팅에 쓰는 중계 주소(…/v1)를 넣어 주세요.', 400, 'nourl');
    const relayKey = String(getSettings().relayKey || '').trim();
    if (!relayKey) throw new RelayError('RELAY_KEY가 없어요. 설정 → 회상 → 임베딩의 "RELAY_KEY" 칸에 워커에 넣은 암호를 넣어 주세요.', 401, 'nokey');
    if (/[\/?#\s%]/.test(relayKey)) throw new RelayError('RELAY_KEY에 / ? # % 나 빈칸이 있으면 주소에 넣을 수 없어요. 워커의 RELAY_KEY를 영문·숫자로 바꿔 주세요.', 400, 'badkey');
    const cred = relayCredential();
    const regions = await relayRegions(base, signal);
    const path = cred.sa
        ? `/v1/projects/${encodeURIComponent(cred.sa.project_id)}/locations/${RELAY_LOCATION}/publishers/google/models/${encodeURIComponent(model)}:predict`
        : `/v1/publishers/google/models/${encodeURIComponent(model)}:predict`;
    const taskType = inputType === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
    const payload = JSON.stringify({ instances: texts.map(content => ({ content, task_type: taskType })) });
    let last = null;
    for (let step = 0; step < regions.length; step++) {
        const at = (relayState.start + step) % regions.length;
        const headers = { 'Content-Type': 'application/json' };
        if (cred.sa) headers.Authorization = `Bearer ${await relayAccessToken(cred.sa, signal)}`;
        else headers['x-goog-api-key'] = cred.key;
        let response;
        try {
            response = await fetch(`${base}${regions[at] ? `/${regions[at]}` : ''}/${relayKey}${path}`, { method: 'POST', headers, body: payload, signal });
        } catch (err) {
            if (signal?.aborted) throw err;
            throw new RelayError('중계에 연결하지 못했어요. 주소가 맞는지, 브라우저에서 중계 주소 뒤에 /health 를 붙인 곳이 열리는지 확인해주세요.', 0, 'unreachable');
        }
        const out = relayOutcome(response.status, await response.text());
        if (out.ok) {
            const preds = Array.isArray(out.json?.predictions) ? out.json.predictions : [];
            const vectors = preds.map(p => p?.embeddings?.values);
            if (vectors.length !== texts.length || vectors.some(v => !Array.isArray(v))) throw new RelayError('Vertex AI가 임베딩을 돌려주지 않았어요.', 502);
            relayState.start = at;
            return vectors;
        }
        if (out.busy) {
            last = out;
            console.warn(LOG_PREFIX, `relay ${regions[at]} busy (${out.code}), trying the next region`);
            continue;
        }
        if (out.relayForbidden) throw new RelayError('중계가 RELAY_KEY를 받지 않았어요 (403). 워커의 RELAY_KEY와 같은 값을 넣어 주세요.', 403, 'relaykey');
        if (out.code === 401 && cred.sa) relayState.token = null;
        throw new RelayError(`Vertex AI 중계 임베딩 실패 (HTTP ${out.code})${out.message ? `: ${out.message}` : ''}`, out.code);
    }
    relayState.start = 0;
    throw new RelayError(`중계 ${regions.length > 1 ? `지역 ${regions.length}곳이 모두` : '쪽이'} 붐벼요 (429). 잠시 뒤 다시 해 볼게요.${last?.message ? ` ${last.message.slice(0, 120)}` : ''}`, 429, 'busy');
}

// The relay is often already a SillyTavern connection profile (Custom, …workers.dev/v1). Its
// address can be read from the profile; its key only when ST lets extensions read saved keys
// (config.yaml allowKeysExposure: true). The Google key is never in a profile.
const RELAY_HOST = /workers\.dev|vercel\.app|supabase\.co\/functions|:\/\/(localhost|127\.0\.0\.1):4\d{3}/i;
function relayProfiles() {
    return (ctx().extensionSettings.connectionManager?.profiles ?? [])
        .filter(p => /^https?:\/\//i.test(String(p?.['api-url'] || '').trim()))
        .sort((a, b) => RELAY_HOST.test(b['api-url']) - RELAY_HOST.test(a['api-url']));
}

async function readProfileKey(profile) {
    try {
        const response = await fetch('/api/secrets/find', {
            method: 'POST',
            headers: ctx().getRequestHeaders(),
            body: JSON.stringify({ key: 'api_key_custom', ...(profile['secret-id'] ? { id: profile['secret-id'] } : {}) }),
        });
        if (!response.ok) return '';
        return String((await response.json())?.value || '').trim();
    } catch {
        return '';
    }
}

async function pickRelayProfile(list) {
    if (list.length === 1) return list[0];
    const c = ctx();
    const wrap = document.createElement('div');
    wrap.innerHTML = `<h3>연결 프로필 고르기</h3><p class="lm-hint">중계 주소를 가져올 연결 프로필을 골라 주세요</p>
<select class="text_pole lm-select" aria-label="연결 프로필">${list.map((p, i) => `<option value="${i}">${esc(p.name || p.id)} · ${esc(p['api-url'])}</option>`).join('')}</select>`;
    const ok = await new c.Popup(wrap, c.POPUP_TYPE.CONFIRM, '', { okButton: '가져오기', cancelButton: '취소', allowVerticalScrolling: true, leftAlign: true }).show();
    return ok ? list[Number(wrap.querySelector('select').value)] : null;
}

async function importRelayFromProfile() {
    const list = relayProfiles();
    if (!list.length) {
        toastr.info('주소가 들어 있는 연결 프로필이 없어요. 실리태번 API 연결에서 Custom(OpenAI 호환)으로 중계 주소(…/v1)를 프로필로 저장한 뒤 다시 눌러 주세요.', '중계 가져오기', { timeOut: 12000 });
        return false;
    }
    const profile = await pickRelayProfile(list);
    if (!profile) return false;
    const s = getSettings();
    s.relayUrl = String(profile['api-url']).trim();
    const key = await readProfileKey(profile);
    if (key) s.relayKey = key;
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    const keyNote = key ? 'RELAY_KEY도 가져왔어요.'
        : s.relayKey ? 'RELAY_KEY는 실리태번이 확장에 보여 주지 않아서, 이미 넣어 둔 값을 그대로 써요.'
            : 'RELAY_KEY는 실리태번이 확장에 보여 주지 않아서 한 번 직접 넣어 주세요 (config.yaml에서 allowKeysExposure: true면 자동으로 가져와요).';
    toastr.success(`"${esc(profile.name || profile.id)}" 프로필의 주소를 가져왔어요. ${keyNote} 구글 키는 프로필에 없어서 따로 넣어야 해요.`, '중계 가져오기', { timeOut: 15000, escapeHtml: false });
    return true;
}

async function relayWireBody(path, body, signal) {
    const model = String(body.model || RELAY_DEFAULT_MODEL);
    const wire = { ...body, source: 'webllm', model: `vertexrelay_${model}` };
    if (path === 'insert') {
        const texts = (body.items || []).map(x => x.text);
        const vectors = texts.length ? await relayEmbed(texts, model, 'document', signal) : [];
        wire.embeddings = Object.fromEntries(texts.map((text, i) => [text, vectors[i]]));
    } else if (path === 'query') {
        const [vector] = await relayEmbed([String(body.searchText || '')], model, 'query', signal);
        wire.embeddings = { [String(body.searchText || '')]: vector };
    }
    return wire;
}

class VectorError extends Error {
    constructor(path, status, body) {
        super(`벡터 ${path} 실패 (HTTP ${status})`);
        this.status = status;
        this.hint = vectorHint(body, status);
    }
}


async function vectorRequest(path, body, signal = null, { retries = 0, shouldStop = null } = {}) {
    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
        if (attempt) {
            // Free embedding keys hit per-minute limits; back off before trying again.
            const wait = [4000, 12000, 30000][attempt - 1] ?? 30000;
            for (let t = 0; t < wait; t += 500) {
                if (shouldStop?.()) throw new Error('aborted');
                await sleep(500);
            }
        }
        const local = body?.source === 'transformers' && path !== 'purge' && path !== 'list';
        if (local) { try { localStorage.setItem(LOCAL_EMBED_PENDING, embedSignature()); } catch { /* ignore */ } }
        try {
            let wire = body;
            if (body?.source === 'voyage' || body?.source === 'vertex_relay') {
                try {
                    wire = body.source === 'voyage' ? await voyageWireBody(path, body, signal) : await relayWireBody(path, body, signal);
                } catch (err) {
                    if (signal?.aborted || !(err instanceof VoyageError || err instanceof RelayError)) throw err;
                    const model = body.model ? ` (${body.model})` : '';
                    lastErr = body.source === 'voyage'
                        ? Object.assign(new Error(err.message), { status: err.status, hint: voyageHint(model) })
                        // A relay error that already names the one thing to fix is shown on its own.
                        : err.kind
                            ? Object.assign(new Error(`Vertex AI 중계${model} 임베딩 실패`), { status: err.status, hint: err.message })
                            : Object.assign(new Error(err.message), { status: err.status, hint: relayHint(model) });
                    // A wrong key or model will not fix itself; rate limits and server errors may.
                    if (err.status >= 400 && err.status < 500 && err.status !== 429) break;
                    continue;
                }
            }
            const response = await fetch(`/api/vector/${path}`, {
                method: 'POST',
                headers: ctx().getRequestHeaders(),
                body: JSON.stringify(wire),
                signal,
            });
            if (!response.ok) {
                lastErr = new VectorError(path, response.status, body);
                if (response.status >= 400 && response.status < 500) break;
                continue;
            }
            if (path === 'list' || path === 'query') return response.json();
            return null;
        } catch (err) {
            if (signal?.aborted || String(err?.message) === 'aborted') throw err;
            lastErr = err;
        } finally {
            if (local) { try { localStorage.removeItem(LOCAL_EMBED_PENDING); } catch { /* ignore */ } }
        }
    }
    throw lastErr;
}

// After a failure, skip embedding calls for a while so replies are not slowed down and
// free quotas recover. Keyword search keeps working in the meantime.
const vectorHealth = { coolUntil: 0, failures: 0 };

function vectorCooling() {
    return Date.now() < vectorHealth.coolUntil;
}

function markVectorFailure() {
    vectorHealth.failures++;
    const minutes = Math.min(30, 2 ** Math.min(vectorHealth.failures, 5));
    vectorHealth.coolUntil = Date.now() + minutes * 60 * 1000;
}

function markVectorOk() {
    vectorHealth.failures = 0;
    vectorHealth.coolUntil = 0;
}

function vectorErrorText(err) {
    return err?.hint ? `${err.message} · ${err.hint}` : String(err?.message || err);
}

// Gemini users already keep a Google AI Studio key in ST; meaning search can use the same key.
async function enableGoogleRecall() {
    const s = getSettings();
    const before = { vectorEnabled: s.vectorEnabled, recallEnabled: s.recallEnabled, embedSource: s.embedSource, embedModel: s.embedModel };
    Object.assign(s, { vectorEnabled: true, recallEnabled: true, embedSource: 'palm', embedModel: '' });
    const ok = await testEmbedding();
    if (!ok) {
        Object.assign(s, before);
        ctx().saveSettingsDebounced();
        syncSettingInputs();
        toastr.warning('ST의 API 연결 → Chat Completion → Google AI Studio에 키가 저장돼 있어야 해요. 설정은 원래대로 돌려 놨어요.', '의미 검색을 켜지 못했어요', { timeOut: 15000 });
        return false;
    }
    ctx().saveSettingsDebounced();
    syncSettingInputs();
    toastr.success('의미 검색을 켰어요. 지금 채팅의 기억을 색인할게요.', 'Google 임베딩');
    if (hasChat()) syncVectors({ notify: true });
    return true;
}

async function testEmbedding() {
    const s = getSettings();
    if (resolvedEmbedSource() === 'transformers') {
        const vs = ctx().extensionSettings?.vectors || {};
        const ok = await lmConfirm('로컬 임베딩', `${isPhone() ? '휴대폰(Termux)에서는 ' : ''}로컬 임베딩 모델(transformers.js)을 실리태번 서버 안에서 불러와요. 메모리가 부족하면 실리태번이 꺼질 수 있어요. 그래도 시험해 볼까요?${s.embedSource === 'inherit' && !vs.enabled_chats && !vs.enabled_files ? ' 성공하면 회상 탭의 임베딩 소스가 로컬로 정해져요.' : ''}`);
        if (!ok) return false;
    }
    let body;
    try {
        body = vectorBody({ collectionId: 'longmem_probe', searchText: '코끼리는 잊지 않아요', topK: 1 });
    } catch (err) {
        toastr.error(esc(err.message), '임베딩 테스트');
        return false;
    }
    setProgress('임베딩 연결 확인 중…', { toast: false });
    const started = Date.now();
    try {
        await vectorRequest('query', body);
        const ms = Date.now() - started;
        markVectorOk();
        if (body.source === 'transformers') {
            if (s.embedSource === 'inherit') s.embedSource = 'transformers';
            s.localEmbedPhoneOk = true;
            s.localEmbedCrashed = '';
            ctx().saveSettingsDebounced();
            syncSettingInputs();
        }
        toastr.success(`${esc(EMBED_LABEL(body.source))}${body.model ? ` · ${esc(body.model)}` : ''} (${(ms / 1000).toFixed(1)}초)`, '임베딩 정상', { escapeHtml: false });
        logActivity('index', `임베딩 연결 정상 · ${EMBED_LABEL(body.source)}${body.model ? ` ${body.model}` : ''}`);
        if (s.vectorEnabled && s.recallEnabled && s.autoIndex && syncState.error) syncVectors({ notify: true });
        return true;
    } catch (err) {
        toastr.error(`${esc(err.hint || '')}<br><small>${esc(err.message)}</small>`, '임베딩 실패', { timeOut: 20000, extendedTimeOut: 8000, escapeHtml: false });
        logActivity('index', `임베딩 실패 · ${vectorErrorText(err)}`, 'err');
        return false;
    } finally {
        vectorRequest('purge', { collectionId: 'longmem_probe' }).catch(() => {});
        if (!busy) setProgress('');
    }
}

let syncing = false;
const syncState = { chatId: null, indexed: 0, total: 0, error: '' };

let syncStop = false;

async function syncVectors({ notify = false, full = false } = {}) {
    const s = getSettings();
    if (full) {
        if (!hasChat()) return toastr.warning('채팅을 먼저 열어주세요.');
        if (!s.indexAllMessages) {
            const ok = await lmConfirm('전체 색인', '숨긴 메시지까지 모든 원본 대사를 검색 대상에 넣을까요? (회상 탭의 "숨긴 메시지까지 전부 색인"이 켜져요)');
            if (ok) {
                s.indexAllMessages = true;
                ctx().saveSettingsDebounced();
                syncSettingInputs();
            }
        }
        if (!s.recallEnabled) return toastr.info('회상이 꺼져 있어요. 회상 탭에서 켜주세요.');
        const memory = getMemory(true);
        if (!denseAllowed()) {
            const n = buildCorpus(memory).length;
            logActivity('index', `키워드 검색 대상 ${n.toLocaleString()}개`);
            const why = s.vectorEnabled ? LOCAL_BLOCK_TEXT[localEmbedBlock()] : '의미 검색이 꺼져 있어요';
            return toastr.info(`${why}. 키워드 검색으로 ${n.toLocaleString()}개를 찾아요. 벡터 색인은 필요 없어요.`, APP_NAME, { timeOut: 12000 });
        }
        if (syncing) return toastr.info('이미 색인하는 중이에요.');
    }
    if (!denseAllowed() || !s.recallEnabled || syncing || !hasChat()) return;
    if (!full && !notify && vectorCooling()) return;
    const memory = full ? getMemory(true) : getMemory(false);
    if (!memory) return;
    syncStop = false;
    const chatId = chatMark();
    syncing = true;
    let inserted = 0;
    let pendingTotal = 0;
    try {
        const corpus = buildCorpus(memory);
        let base = vectorBody({ collectionId: collectionId() });
        const list = async () => new Set((await vectorRequest('list', base, null, { retries: 1 })).map(Number));
        let saved = await list();
        if (!stillSameChat(chatId)) return;
        if (ownCollection(corpus, saved)) {
            base = vectorBody({ collectionId: collectionId() });
            saved = await list();
        }
        const wanted = new Set(corpus.map(x => x.hash));
        const toInsert = corpus.filter(x => !saved.has(x.hash));
        const toDelete = [...saved].filter(h => !wanted.has(h));
        pendingTotal = toInsert.length;
        const loud = notify || toInsert.length > 100;
        if (loud) setProgress(`색인 준비 중 · 대상 ${corpus.length.toLocaleString()}개`);
        const size = insertBatchSize(base);
        const pace = isRemoteEmbed(base.source) ? 400 : 0;
        for (let i = 0; i < toInsert.length; i += size) {
            if (!stillSameChat(chatId)) return;
            if (syncStop) throw new Error('aborted');
            // Embedding requests share the SillyTavern server with the reply; wait while one is generated.
            for (let w = 0; w < 600 && stIsGenerating(); w++) await sleep(500);
            setProgress(`벡터 색인 중 ${Math.min(i + size, toInsert.length).toLocaleString()}/${toInsert.length.toLocaleString()}`, { toast: loud });
            const items = toInsert.slice(i, i + size).map(x => ({ hash: x.hash, text: x.text.slice(0, 6000), index: x.from ?? 0 }));
            await vectorRequest('insert', { ...base, items }, null, { retries: 3, shouldStop: () => syncStop || !stillSameChat(chatId) });
            inserted += items.length;
            if (pace) await sleep(pace);
        }
        if (toDelete.length) await vectorRequest('delete', { ...base, hashes: toDelete }, null, { retries: 1 });
        markVectorOk();
        Object.assign(syncState, { chatId, indexed: corpus.length, total: corpus.length, error: '' });
        const raw = corpus.filter(x => x.kind === 'raw').length;
        if (notify || toInsert.length || toDelete.length) {
            logActivity('index', `벡터 ${corpus.length.toLocaleString()}개 (원본 묶음 ${raw.toLocaleString()}) · 새로 ${toInsert.length} · 정리 ${toDelete.length}`);
        }
        if (notify) toastr.success(`총 ${corpus.length.toLocaleString()}개 (새로 ${toInsert.length.toLocaleString()}개)${s.indexAllMessages ? ' · 숨긴 메시지 포함' : ''}`, '색인 완료');
    } catch (err) {
        if (String(err?.message) === 'aborted') {
            logActivity('index', '색인을 중지했어요', 'warn');
            return;
        }
        console.error(LOG_PREFIX, 'vector sync failed', err);
        markVectorFailure();
        const left = pendingTotal - inserted;
        const partial = inserted ? ` (${inserted.toLocaleString()}개는 저장됨, 남은 ${left.toLocaleString()}개는 나중에 이어서)` : '';
        Object.assign(syncState, { chatId, error: vectorErrorText(err) + partial });
        const minutes = Math.round((vectorHealth.coolUntil - Date.now()) / 60000);
        logActivity('index', `색인 실패${partial} · ${minutes}분 동안 키워드 검색만 쓰고 다시 시도해요 · ${vectorErrorText(err)}`, 'err');
        if (notify) {
            toastr.error(`${esc(err?.hint || '')}${partial ? `<br>${esc(partial.trim())}` : ''}<br><small>${esc(String(err?.message || err))}</small>`, '벡터 색인 실패', { timeOut: 20000, extendedTimeOut: 8000, escapeHtml: false });
        }
    } finally {
        syncing = false;
        if (!busy) setProgress('');
        updateStatus();
    }
}

async function purgeVectors() {
    try {
        await vectorRequest('purge', { collectionId: collectionId() });
    } catch (err) {
        console.warn(LOG_PREFIX, 'vector purge failed', err);
    }
}

async function denseSearch(query, limit) {
    const s = getSettings();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), s.queryTimeoutMs);
    try {
        const result = await vectorRequest('query', vectorBody({
            collectionId: collectionId(),
            searchText: query,
            topK: limit,
            threshold: s.vectorThreshold / 100,
        }), controller.signal);
        return (result?.metadata || []).map(m => Number(m.hash));
    } finally {
        clearTimeout(timer);
    }
}

// ---------------------------------------------------------------- hybrid recall

// v2.8.5: 전개지시M (DenBzs/Direction-Manager-DB) puts its direction into the prompt after this
// extension has run, as a system message, so the chat never shows it. With full impersonation the
// user's lines live there and the send is empty. Its world-info scan copy is readable here (no
// prompt position, text of the character, story and chat tabs by default), so the direction counts
// as this turn's input: it steers the search and the turn is not treated as "no input".
const DIRECTION_PROMPT_KEY = 'Direction-Manager-DB-wi-scan';
const DIRECTION_MAX_CHARS = 1500;

function directionText() {
    const value = ctx().extensionPrompts?.[DIRECTION_PROMPT_KEY]?.value;
    return typeof value === 'string' ? value.trim().slice(-DIRECTION_MAX_CHARS) : '';
}

function recallQuery(recentChat, { noInput = false } = {}) {
    const s = getSettings();
    // With no new message from the user, the turn continues the latest message, so only that
    // message and the one before it steer the search: older lines of the scan window often
    // belong to a scene that has already ended and pulled it back in.
    const msgs = (recentChat || []).filter(m => m && !m.is_system).slice(noInput ? -Math.min(2, s.recallScan) : -s.recallScan);
    // Newest message last and repeated, so it weighs most.
    const lines = msgs.map(m => stripMessage(m.mes));
    if (lines.length) lines.push(lines[lines.length - 1]);
    if (noInput && lines.length) lines.push(lines[lines.length - 1]);
    const direction = directionText();
    if (direction) lines.push(direction);
    return lines.join('\n').slice(-3000);
}

// True when this reply gets no new message from the user: an empty send, a continue, or a chat
// where the AI also writes the user's part. The latest message in the prompt is then the AI's.
function isNoInputTurn(chat, type) {
    if (type === 'continue') return true;
    if (type === 'impersonate') return false;
    if (directionText()) return false;
    const list = Array.isArray(chat) ? chat : [];
    for (let i = list.length - 1; i >= 0; i--) {
        const m = list[i];
        if (!m || m.is_system || isQrMessage(m)) continue;
        return !m.is_user;
    }
    return false;
}

// ---------------------------------------------------------------- per-turn topic gate
// The names of the cast are in nearly every note of a story. A turn that shared nothing with an
// old note but "깡" and "린" used to be enough to recall it, and importance then picked the most
// dramatic scene: a casual "what are you doing tomorrow?" brought back an old bedroom scene, and
// with full impersonation and an empty send (nothing new from the user) the model simply carried
// on with that scene. For the per-turn recall a note must now share at least one real word, not
// a name and not a word found in most notes, with the latest exchange (the last two messages).
const TURN_FOCUS_MESSAGES = 2;
const DENSE_FREE_RANKS = 2;

function turnFocus(recentChat) {
    return (recentChat || []).filter(m => m && !m.is_system).slice(-TURN_FOCUS_MESSAGES)
        .map(m => stripMessage(m.mes)).concat(directionText() || []).join('\n').slice(-3000);
}

function personNameKeys(memory, recentChat) {
    const keys = new Set();
    const add = (n) => {
        for (const part of nameParts(n)) {
            for (const w of [part, ...part.split(/\s+/)]) {
                const k = normName(w);
                if (k) keys.add(k);
                if (hasHangul(w) && HANGUL_HONORIFIC_RE.test(w)) keys.add(normName(w.replace(HANGUL_HONORIFIC_RE, '')));
            }
        }
    };
    for (const m of memory?.cast || []) for (const n of memberNames(m)) add(n);
    const c = ctx();
    add(c.name1);
    add(c.name2);
    for (const m of (recentChat || []).slice(-20)) if (m?.name) add(m.name);
    return keys;
}

function turnTopicTokens(memory, focus, recentChat) {
    const names = personNameKeys(memory, recentChat);
    const isName = (w) => {
        if (names.has(normName(w))) return true;
        const st = koStem(w);
        if (st && names.has(normName(st))) return true;
        return hasHangul(w) && HANGUL_HONORIFIC_RE.test(w) && names.has(normName(w.replace(HANGUL_HONORIFIC_RE, '')));
    };
    const out = new Set();
    for (const w of wordsOf(focus)) if (!isName(w)) for (const t of rootTokens(w)) out.add(t);
    return out;
}

function wordsOf(text) {
    return String(text || '').normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
}

// One syllable or one letter says nothing about the topic (뭐, 한, 할). In a Korean word only
// the pieces it starts with are its root (커피잔을 → 커피잔, 커피); the later pieces are endings
// and particles (으며, 잔을, 이나) that every line has, or parts of other words (삼켰다 → 켰다).
function rootTokens(word) {
    const hangul = HANGUL_WORD_RE.test(word);
    return tokenize(word).filter(t => [...t].length >= 2 && !KO_FILLER.has(t) && !STOPWORDS.has(t) && (!hangul || word.startsWith(t)));
}

// Words of one syllable that say nothing about a topic (pronouns, adverbs, "do", "thing").
const KO_ONE_STOP = new Set([...'나너저그이것뭐왜좀잘더또안못다한할수때거게걸건데줄일날번등중내네제니걔쟤얘해참꼭막곧늘딱확쭉오와응음아어요자뿐듯척체양만도']);

// The one-syllable root of a Korean word: the word itself (검) or its stem before a particle (검을).
function oneSyllableRoots(word) {
    if (!HANGUL_WORD_RE.test(word)) return [];
    const chars = [...word];
    const st = chars.length === 1 ? word : koStem(word);
    return st && [...st].length === 1 && !KO_ONE_STOP.has(st) ? [st] : [];
}

const oneCache = new Map();
function docOnes(item) {
    let ones = oneCache.get(item.hash);
    if (!ones) {
        ones = new Set();
        for (const w of wordsOf(item.text)) for (const t of oneSyllableRoots(w)) ones.add(t);
        oneCache.set(item.hash, ones);
        if (oneCache.size > 20000) oneCache.clear();
    }
    return ones;
}

const rootCache = new Map();
function docRoots(item) {
    let roots = rootCache.get(item.hash);
    if (!roots) {
        roots = new Set();
        for (const w of wordsOf(item.text)) for (const t of rootTokens(w)) roots.add(t);
        rootCache.set(item.hash, roots);
        if (rootCache.size > 20000) rootCache.clear();
    }
    return roots;
}

function turnTopicGate(memory, focus, recentChat, corpus, { extra = '', user = '' } = {}) {
    const tokens = turnTopicTokens(memory, `${focus}\n${extra}`, recentChat);
    const df = (t) => { let n = 0; for (const x of corpus) if (docRoots(x).has(t)) n++; return n; };
    // Words found in most notes (a name the cast list misses, the narrator's habits) are no topic.
    if (corpus.length >= 8) {
        for (const t of [...tokens]) if (df(t) > corpus.length * 0.5) tokens.delete(t);
        // A name that is in only a few notes says what the scene is about (a side character, a
        // rival who comes back), unlike the user's and the main character's names, which are in
        // nearly all of them. Such a rare name counts as a topic word.
        for (const t of rareNameTokens(memory, focus, recentChat)) if (df(t) <= Math.max(1, corpus.length * RARE_NAME_SHARE)) tokens.add(t);
    }
    // v2.8.2: a one-syllable word with its particle (해가, 눈이, 길을) said by the other side of the
    // exchange is too common to carry a memory alone: "해가 나무 사이로 올라왔다" in the reply
    // before brought back three unrelated scenes with "해가" in them. Such a word still counts
    // when the user wrote it, or together with a second shared word.
    const userWords = new Set(wordsOf(user).map(w => w.toLowerCase()));
    const weak = new Set();
    for (const w of wordsOf(focus)) {
        const st = HANGUL_WORD_RE.test(w) ? koStem(w) : '';
        if (st && [...st].length === 1 && !userWords.has(w.toLowerCase())) for (const t of rootTokens(w)) weak.add(t);
    }
    for (const w of userWords) for (const t of rootTokens(w)) weak.delete(t);
    // v2.8.2: a one-syllable noun the user wrote (검, 빚, 집, 꿈) is often the whole topic
    // ("내 검 어디 뒀지?") but was never a topic word. It counts now, from the user's own line only.
    const ones = new Set();
    const names = personNameKeys(memory, recentChat);
    for (const w of wordsOf(user)) for (const t of oneSyllableRoots(w)) if (!names.has(normName(t))) ones.add(t);
    if (corpus.length >= 8) for (const t of [...ones]) { let n = 0; for (const x of corpus) if (docOnes(x).has(t)) n++; if (n > corpus.length * 0.5) ones.delete(t); }
    return (item) => {
        if (!tokens.size && !ones.size) return false;
        const roots = docRoots(item);
        if (ones.size) { const o = docOnes(item); for (const t of ones) if (o.has(t)) return t; }
        const soft = [];
        for (const t of tokens) {
            if (!roots.has(t)) continue;
            if (!weak.has(t)) return t;
            soft.push(t);
        }
        return soft.length >= 2 ? soft.slice(0, 2).join(', ') : false;
    };
}

// A name in at most this share of the notes counts as a topic word for the per-turn gate.
const RARE_NAME_SHARE = 0.15;

function rareNameTokens(memory, focus, recentChat) {
    const names = personNameKeys(memory, recentChat);
    const c = ctx();
    const main = new Set([c.name1, c.name2].filter(Boolean).flatMap(n => nameParts(n)).map(n => normName(n)));
    const out = new Set();
    for (const w of wordsOf(focus)) {
        const base = hasHangul(w) ? (koStem(w) || w) : w;
        const key = normName(base);
        const isName = names.has(key) || names.has(normName(w));
        if (!isName || main.has(key) || main.has(normName(w))) continue;
        for (const t of rootTokens(base)) out.add(t);
        if ([...base].length >= 2) out.add(base.toLowerCase());
    }
    return out;
}

// How many of the newest chat messages count as "still in the prompt" when they are not hidden.
const RECALL_RECENT_WINDOW = 60;

// ---------------------------------------------------------------- recall cooldown and mute
// Recall always fills its slots, so one striking old scene can be handed to the model turn after
// turn, and models take that as a cue to reminisce ("like the crab in Ginza 29 years ago"). For the
// per-turn recall, a scene sent in the last few turns, or one the AI already brought up in a
// recent reply, ranks lower; words the user muted for this chat keep a scene out entirely.
const RECALL_COOLDOWN_TURNS = 3;
let recallRecent = { chatId: null, turns: [] };

function recallTurns() {
    const id = chatMark();
    if (recallRecent.chatId !== id) recallRecent = { chatId: id, turns: [] };
    return recallRecent.turns;
}

function noteRecallTurn(results) {
    const turns = recallTurns();
    turns.push(new Set(results.map(r => r.item.hash)));
    while (turns.length > RECALL_COOLDOWN_TURNS) turns.shift();
}

function recallMuteWords(memory) {
    return String(memory?.recallMute || '').split(/[\n,，、]+/).map(w => w.trim().toLowerCase()).filter(w => w.length >= 1).slice(0, 50);
}

function isMutedRecall(item, words) {
    if (!words.length) return false;
    const hay = `${item.display || ''} ${item.text || ''}`.toLowerCase();
    return words.some(w => hay.includes(w));
}

// Lower score for scenes sent recently or already echoed by the AI in its last replies.
function recallCooldown() {
    const turns = recallTurns();
    const replies = (ctx().chat || []).filter(m => m && !m.is_user && !m.is_system).slice(-2).map(m => String(m.mes || '').toLowerCase()).join('\n');
    return (item) => {
        let factor = 1;
        for (const t of turns) if (t.has(item.hash)) factor *= 0.7;
        const echoed = (item.keywords || []).some(k => String(k).trim().length >= 2 && replies.includes(String(k).trim().toLowerCase()));
        if (echoed) factor *= 0.5;
        return factor;
    };
}

// A person asked about in one script is found in notes written in another: 사쿠라 finds さくら
// and Sakura, 린쨩 finds 린. Cross-language retrieval research finds named entities are what a
// translated query most often misses, and transliterating them recovers much of the loss.
// Every known spelling of each person named in the query is added to it.
function withNameVariants(memory, query) {
    const cast = memory?.cast || [];
    if (!cast.length) return query;
    const index = nameVariantIndex(cast);
    const raw = String(query).normalize('NFKC').match(/[\p{L}\p{N}]+/gu) || [];
    const words = new Set();
    for (const w of raw) {
        words.add(w);
        const st = koStem(w);
        if (st) words.add(st);
        if (hasHangul(w)) for (let i = 2; i < w.length; i++) words.add(w.slice(0, i));
    }
    const hits = new Set();
    for (const w of words) {
        const keys = [normName(w)];
        if (w.length >= 2) {
            const jk = jaNameKey(w);
            if (jk) keys.push(`j:${jk}`);
            if (hasHangul(w) || isLatinName(w)) { const lk = looseNameKey(w); if (lk) keys.push(`l:${lk}:${hasHangul(w) ? 'h' : 'r'}`); }
            if (hasHangul(w) && HANGUL_HONORIFIC_RE.test(w)) keys.push(normName(w.replace(HANGUL_HONORIFIC_RE, '')));
        }
        for (const k of keys) for (const m of index.get(k) || []) hits.add(m);
    }
    if (!hits.size) return query;
    const extra = [];
    for (const m of hits) {
        for (const n of memberNames(m).filter(Boolean)) {
            if (!raw.some(w => w === n)) extra.push(n);
            // Spellings the notes may use without having them as aliases: さくら -> sakura, 깡 -> kkang.
            if (hasKana(n)) extra.push(kanaToRomaji(n));
            else if (hasHangul(n)) extra.push(romanizeHangul(n));
        }
    }
    return extra.length ? `${query} ${[...new Set(extra)].join(' ')}` : query;
}

// Every key a name can be met by, built once per cast: the name itself, its kana/Hangul/romaji
// key, and its loose romanized key for the other script (a Hangul name meets a romanized word
// and the other way round, as in sameCharacterName).
let nameIndexCache = { sig: '', index: null };
function nameVariantIndex(cast) {
    const sig = cast.map(m => memberNames(m).join('|')).join('\n');
    if (nameIndexCache.sig === sig) return nameIndexCache.index;
    const index = new Map();
    const put = (k, m) => { if (!k) return; if (!index.has(k)) index.set(k, new Set()); index.get(k).add(m); };
    for (const m of cast) {
        for (const full of memberNames(m).filter(Boolean)) {
            for (const n of nameParts(full)) {
                put(normName(n), m);
                const jk = jaNameKey(n);
                if (jk && !/[\u4E00-\u9FFF]/.test(n)) put(`j:${jk}`, m);
                if (hasHangul(n) || isLatinName(n)) { const lk = looseNameKey(n); if (lk) put(`l:${lk}:${hasHangul(n) ? 'r' : 'h'}`, m); }
            }
        }
    }
    nameIndexCache = { sig, index };
    return index;
}

// ---------------------------------------------------------------- reminiscing and naming (v2.6.0)
// "기억나?", "그날 밤", "처음 만났을 때": the user is asking about the past, so this turn the recall
// may bring a little more than usual. Only the user's own latest message counts (never the AI's,
// whose narration says "그때" all the time), and the topic gate still applies.
const REMINISCE_RES = [
    /기억\s*(?:나|해(?!\s*(?:둘|둬|두|놓|놔|줘|내))|하니|하냐|하지|하죠|하세요|하시|안\s*나|못\s*해|못\s*하|할\s*거)|생각\s*(?:나|안\s*나)|몇\s*번이나|몇\s*번째|전부\s*말해|다\s*말해/,
    /(?<!\b(?:will|must|always)\s)(?<!['’]ll\s)\b(?:remember|recall)\b(?!\s+to\b)|the first time (?:we|you|i)\b|last time (?:we|you|i)\b/i,
    /覚えて|思い出|初めて会った/,
    /记得|想起|第一次见/,
];
// v2.8.34: words that also just tell a story ("at that time the shop had two ovens",
// "그때 종이 울렸다"). They count when the line is about the past the two share: said aloud,
// asked, or about "us".
const REMINISCE_SOFT_RES = [
    /그때|그\s*날|그날\s*밤|예전에|옛날에|처음\s*(?:만났|만난|봤|본)|지난번|저번에/,
    /back then|that (?:day|night|time)/i,
    /あの(?:日|時|とき|夜|頃)|この前/,
    /那天|那时|那次|那晚|上次/,
];
const REMINISCE_EXTRA = 0.5; // share of extra recall items and budget on such a turn

const QUOTED_RE = /"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|『[^』\n]*』/g;

function sharedPast(line, quotesInMessage) {
    if (/[?？]/.test(line) || /\b(?:we|us|our)\b/i.test(line) || /우리|私たち|俺たち|僕たち|二人で|我们|咱们|你/.test(line)) return true;
    // Chinese has no ending that tells a narrator's line from a spoken one.
    if (!/[가-힣ぁ-ヿ]/.test(line)) return false;
    // Outside the quotation marks of a message that has them, or in the plain past of a narrator.
    return !quotesInMessage && !/다[.!…~\s]*$/.test(line) && !/(?:바로|마침|就在)\s*(?:그때|그\s*날|那时)/.test(line);
}

function reminisceCue(text) {
    const t = String(text || '').normalize('NFKC').slice(-1500);
    for (const re of REMINISCE_RES) {
        const m = t.match(re);
        if (m) return m[0].trim();
    }
    const said = t.match(QUOTED_RE) || [];
    const told = t.replace(QUOTED_RE, ' ').split(/\n+|(?<=[.!?。！？…])\s*/).filter(x => sharedPast(x, said.length > 0));
    for (const line of [...said, ...told]) {
        for (const re of REMINISCE_SOFT_RES) {
            const m = line.match(re);
            if (m) return m[0].trim();
        }
    }
    return '';
}

// The user's latest message, when the latest message of the turn is the user's.
// v2.8.18: a reply to "ㅋㅋㅋ", "응", "ok" or "うん" has nothing to look up by meaning: the meaning
// search then only paid for a call and brought back whatever was nearest to the scene so far.
// Only whole messages that are a filler or a laugh count; a short question ("열쇠는?") does not.
const SMALL_TALK_WORDS = new Set([
    '응', '웅', '엉', '어', '네', '넹', '넵', '예', '아', '오', '음', '흠', '그래', '그래요', '그럼', '좋아', '좋아요', '알았어', '알겠어', '알겠어요', '고마워', '고마워요', '맞아', '헐', '대박', '오케이', '굿',
    'ok', 'okay', 'k', 'kk', 'yes', 'yeah', 'yep', 'yup', 'no', 'nope', 'sure', 'lol', 'lmao', 'haha', 'hehe', 'hmm', 'hm', 'mhm', 'oh', 'ah', 'wow', 'thanks', 'thx', 'ty', 'nice', 'cool',
    'はい', 'うん', 'ええ', 'そう', 'そうか', 'そうだね', 'なるほど', 'ありがとう', 'へえ', 'ふーん', 'おお', 'ok',
    '嗯', '嗯嗯', '好', '好的', '哦', '噢', '是', '对', '行', '可以', '谢谢', '哈哈',
]);
function isSmallTalk(text) {
    const t = String(text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}~]+/gu, '');
    if (!t) return false;
    // NFKC turns the jamo ㅋ ㅎ ㅠ ... into their conjoining forms (U+1100 block), so both are listed.
    if (/^(?:[ㅋㅎㅠㅜㄷㅇㄱ\u110F\u1112\u1172\u116E\u1103\u110B\u1100\u11BC\u11A8]+|w+|草+|笑+|哈+|呵+|嘻+|lo+l|(?:ha)+|(?:he)+)$/u.test(t)) return true;
    return SMALL_TALK_WORDS.has(t);
}

// v2.8.18: the user's newest message, one search per sentence. The usual query is the last few
// messages together, where a short question after a long reply ("할아버지 열쇠는?") weighed
// little; each of its sentences now gets its own keyword ranking. Keyword search only (no API).
const USER_SENTENCE_QUERIES = 4;
function userSentenceQueries(text) {
    const lines = String(text || '').split(/\n+/).flatMap(l => splitSentences(l));
    return lines.map(x => x.trim()).filter(x => x.replace(/[\s\p{P}\p{S}]+/gu, '').length >= 2 && !isSmallTalk(x)).slice(-USER_SENTENCE_QUERIES);
}

function latestUserText(recentChat) {
    const list = (recentChat || []).filter(m => m && !m.is_system);
    const last = list[list.length - 1];
    return last?.is_user ? stripMessage(last.mes) : '';
}

// Every key a word may meet a person by (name, its parts, without a Korean honorific).
function memberKeys(m) {
    const keys = new Set();
    for (const full of memberNames(m).filter(Boolean)) {
        for (const n of [full, ...nameParts(full)]) {
            const k = normName(n);
            if (k) keys.add(k);
            if (hasHangul(n) && HANGUL_HONORIFIC_RE.test(n)) keys.add(normName(n.replace(HANGUL_HONORIFIC_RE, '')));
        }
    }
    return keys;
}

// True when a word of the text is one of the person's names. Word by word, so the short name
// 린 is not found inside 기린 and 진 is not found inside 진짜.
function textNames(text, keys) {
    for (const w of wordsOf(text)) {
        if (keys.has(normName(w))) return true;
        const st = hasHangul(w) ? koStem(w) : '';
        if (st && keys.has(normName(st))) return true;
        if (hasHangul(w) && HANGUL_HONORIFIC_RE.test(w) && keys.has(normName(w.replace(HANGUL_HONORIFIC_RE, '')))) return true;
    }
    return false;
}

const NAMED_RECENT_MESSAGES = 20; // a person named in these is already in the scene
const NAMED_PER_PERSON = 2;
const NAMED_TOTAL = 3;
const NAMED_MAX_SHARE = 0.5;

// People the user names who have not been in the recent chat: someone who comes back after a
// long time. Their old memories are what the model is missing, and they often share no other
// word with the line that names them ("린은 요즘 어떻게 지내?").
function namedAbsentMembers(memory, userText, recentChat) {
    const cast = memory?.cast || [];
    if (!userText || !cast.length) return [];
    const c = ctx();
    const main = [c.name1, c.name2].filter(Boolean);
    const before = (recentChat || []).filter(m => m && !m.is_system).slice(0, -1).slice(-NAMED_RECENT_MESSAGES)
        .map(m => stripMessage(m.mes)).join('\n');
    const out = [];
    for (const m of cast) {
        if (memberNames(m).some(n => main.some(x => sameCharacterName(n, x)))) continue;
        const keys = memberKeys(m);
        if (!keys.size || !textNames(userText, keys) || textNames(before, keys)) continue;
        out.push({ member: m, keys });
    }
    return out;
}

function mentionsMember(item, keys) {
    if ((item.characters || []).some(n => keys.has(normName(n)))) return true;
    return textNames(item.text, keys);
}

async function hybridRecall(memory, query, { useDense = true, topK = null, budget = null, noRaw = false, forTurn = false, focus = null, recentChat = null, explain = false, allNodes = false, before = Infinity } = {}) {
    const s = getSettings();
    // A turn where the user asks about the past gets a little more room (v2.6.0).
    const userText = forTurn ? latestUserText(recentChat) : '';
    const reminisce = userText ? reminisceCue(userText) : '';
    const more = (n) => (reminisce ? n + Math.ceil(n * REMINISCE_EXTRA) : n);
    const maxItems = more(topK ?? s.recallTopK);
    const maxTokens = reminisce ? Math.round((budget ?? s.recallTokenBudget) * (1 + REMINISCE_EXTRA)) : (budget ?? s.recallTokenBudget);
    const corpus = buildCorpus(memory);
    const queries = (Array.isArray(query) ? query : [query]).map(q => String(q || '').trim()).filter(Boolean);
    if (!corpus.length || !queries.length) return { results: [], dense: false };
    const pool = Math.max(maxItems * 4, 20);
    const chatNow = ctx().chat || [];
    // Anything whose messages are still shown to the AI in the recent chat is already in the
    // prompt. Sending it again as a "moment from earlier" made models jump back to a scene from
    // a few turns ago (or resume one that had ended) instead of continuing the current one.
    const recentFrom = chatNow.length - RECALL_RECENT_WINDOW;
    const visibleRaw = (x) => Number.isInteger(x.from) && x.from >= 0
        && (x.kind === 'raw' ? x.from > memory.cursor || x.from >= recentFrom : forTurn && x.from >= recentFrom)
        && rangeIndices(x.from, x.to ?? x.from).every(i => chatNow[i] && !chatNow[i].is_system);
    const muted = forTurn ? recallMuteWords(memory) : [];
    // Timeline summaries: only the ones not already in the always-on block, and only when the
    // memory is layered (otherwise every summary is in the block).
    const core = coreNodeIds(memory);
    // v2.8.34: the reply check is shown the newest summaries only, so it searches all of them
    // (allNodes), and nothing from the checked reply on (before).
    const nodeOut = (x) => !allNodes && x.kind === 'node' && (!core || core.has(x.nodeId));
    // Events and lines from an episode whose summary is in the block in full (the newest four are
    // never shortened) only said the same thing again, as if it were a separate memory. A turn
    // that asks about the past still gets them.
    const fullNodes = forTurn && !reminisce
        ? (core ? (memory.timeline || []).filter(n => core.has(n.id)) : memory.timeline || []).slice(-4).filter(n => n.tier !== 'chapter' && Number.isInteger(n.from) && n.from >= 0)
        : [];
    // v2.8.25: older episodes the block really shows to the end count too, for events only: the
    // original lines hold more than the summary does.
    const block = forTurn && !reminisce ? macroTexts.main || '' : '';
    const shownNodes = block
        ? (memory.timeline || []).filter(n => n.tier !== 'chapter' && Number.isInteger(n.from) && n.from >= 0 && (!core || core.has(n.id))
            && String(n.text || '').trim() && block.includes(String(n.text).trim().slice(-80)))
        : [];
    const within = (x) => (n) => x.from >= n.from && (x.to ?? x.from) <= n.to;
    const inFullNode = (x) => (x.kind === 'event' || x.kind === 'raw') && Number.isInteger(x.from)
        && (fullNodes.some(within(x)) || (x.kind === 'event' && shownNodes.some(within(x))));
    const searchable = corpus.filter(x => !((x.to ?? x.from ?? -1) >= before) && !nodeOut(x) && !visibleRaw(x) && !inFullNode(x) && !(noRaw && x.kind === 'raw') && !isMutedRecall(x, muted));
    // v2.8.1 recall tester: why things were left out. Only counted when asked for.
    const why = explain ? {
        left: {
            block: corpus.filter(nodeOut).length,
            recent: corpus.filter(x => !nodeOut(x) && visibleRaw(x)).length,
            fullNode: corpus.filter(x => !nodeOut(x) && !visibleRaw(x) && inFullNode(x)).length,
            noRaw: noRaw ? corpus.filter(x => x.kind === 'raw').length : 0,
            muted: muted.length ? corpus.filter(x => isMutedRecall(x, muted)).length : 0,
        },
        gated: [],
        skip: new Map(),
    } : null;
    const byHash = new Map(searchable.map(x => [x.hash, x]));
    const lists = [];
    let dense = false;
    // Meaning searches for all queries run at the same time instead of one after another.
    const smallTalk = forTurn && !reminisce && isSmallTalk(userText);
    const denseOn = useDense && denseAllowed() && !vectorCooling() && !smallTalk;
    const denseLists = denseOn ? await Promise.all(queries.map(q => denseSearch(q, pool).then(
        hashes => { dense = true; return hashes.map(h => byHash.get(h)).filter(Boolean); },
        err => { console.warn(LOG_PREFIX, 'dense search skipped', err); return err; },
    ))) : [];
    const denseErr = denseLists.find(x => x instanceof Error && x.name !== 'AbortError');
    if (denseErr) {
        markVectorFailure();
        logActivity('recall', `의미 검색 실패, 키워드 검색으로 대체 · ${vectorErrorText(denseErr)}`, 'warn');
    }
    // Per-turn recall follows the latest exchange: keyword matches need a shared word that is not
    // a name. Meaning search finds paraphrases and other languages, so its top hits stay, but
    // the rest of its list must pass the same check.
    // Queries the model wrote from the latest messages (search expansion) say the same topic in
    // other words, so their words count for the check too: "처음 만난 날" can then reach a note
    // about "카페에서 우연히 마주친 일" through the expansion's "카페".
    const onTopic = forTurn && focus != null ? turnTopicGate(memory, focus, recentChat, searchable, { extra: queries.slice(1).join('\n'), user: userText }) : null;
    queries.forEach((q, i) => {
        const items = denseLists[i];
        if (Array.isArray(items) && items.length) lists.push(onTopic ? items.filter((x, rank) => rank < DENSE_FREE_RANKS || onTopic(x)) : items);
        const keyword = bm25Search(searchable, withNameVariants(memory, q), pool);
        lists.push(onTopic ? keyword.filter(onTopic) : keyword);
        if (why && onTopic) for (const x of keyword) if (!onTopic(x) && !why.gated.some(g => g.hash === x.hash)) why.gated.push(x);
    });
    const sentences = forTurn ? userSentenceQueries(userText) : [];
    for (const q of sentences) {
        const keyword = bm25Search(searchable, withNameVariants(memory, q), pool);
        lists.push(onTopic ? keyword.filter(onTopic) : keyword);
    }

    // Reciprocal rank fusion, then rerank by relevance, importance and recency.
    const fused = new Map();
    for (const list of lists) {
        list.forEach((item, rank) => {
            const entry = fused.get(item.hash) || { item, rrf: 0 };
            entry.rrf += 1 / (60 + rank + 1);
            fused.set(item.hash, entry);
        });
    }
    const maxRrf = Math.max(...[...fused.values()].map(x => x.rrf), 1e-9);
    const wRel = s.relevanceWeight;
    const wImp = s.importanceWeight;
    const wRec = s.recencyWeight;
    const wSum = (wRel + wImp + wRec) || 1;
    const cursor = Math.max(memory.cursor, 1);
    const cool = forTurn ? recallCooldown() : () => 1;
    const scoreItem = (item, relevance) => {
        const importance = ((item.importance || 3) - 1) / 4;
        const recency = Math.min(1, Math.max(0, (item.to ?? 0) / cursor));
        return cool(item) * (wRel * relevance + wImp * importance + wRec * recency) / wSum;
    };
    const ranked = [...fused.values()].map(({ item, rrf }) => {
        const relevance = rrf / maxRrf;
        return { item, score: scoreItem(item, relevance), relevance, why: onTopic ? onTopic(item) || '' : '' };
    }).sort((a, b) => b.score - a.score);
    // v2.8.18: optional rerank. Not on small talk, not in the keyword-only fallback.
    const rerankWith = forTurn && useDense && !smallTalk ? rerankReady() : '';
    const reranked = rerankWith ? await rerankTop(ranked, userText || focus || queries[0], scoreItem, rerankWith) : false;

    // Someone the user names who has not been in the recent chat: a few of their memories go in
    // even when they share no other word with the line or rank low (v2.6.0). Events and notes
    // first; they take the first slots, so the usual limits still hold.
    // Someone in most of the notes is the main cast, always around: not a person coming back.
    const named = (forTurn ? namedAbsentMembers(memory, userText, recentChat) : [])
        .filter(({ keys }) => searchable.length < 8 || searchable.filter(x => mentionsMember(x, keys)).length <= searchable.length * NAMED_MAX_SHARE)
        .slice(0, 2);
    if (named.length) {
        const sure = [];
        const scoreOf = new Map(ranked.map(r => [r.item.hash, r.score]));
        for (const { member, keys } of named) {
            const mine = searchable.filter(x => !sure.some(r => r.item.hash === x.hash) && mentionsMember(x, keys))
                .sort((a, b) => (a.kind === 'node') - (b.kind === 'node') || (b.importance || 3) - (a.importance || 3) || (b.to ?? 0) - (a.to ?? 0))
                .slice(0, NAMED_PER_PERSON);
            for (const item of mine) {
                if (sure.length >= NAMED_TOTAL) break;
                sure.push({ item, score: scoreOf.get(item.hash) || 0, relevance: 0, why: `이름: ${memberNames(member)[0]}`, named: true });
            }
        }
        if (sure.length) {
            const ids = new Set(sure.map(r => r.item.hash));
            ranked.splice(0, ranked.length, ...sure, ...ranked.filter(r => !ids.has(r.item.hash)));
        }
    }

    const picked = [];
    let tokens = 0;
    let count = 0;
    const usedRaw = [];
    // Older summaries have their own small quota and budget, so a long chapter does not push the
    // events and lines out (and the other way round).
    // v2.8.35: allNodes is a look-up, not the prompt. Without layered memory it got no summary at all.
    const nodeMax = allNodes ? Math.max(2, Math.ceil(maxItems / 2)) : core ? clampInt(s.relevantNodes, 0, 10, 2) + (reminisce ? 1 : 0) : 0;
    const nodeBudget = allNodes ? Math.max(1200, maxTokens) : Math.round(Math.max(200, Number(s.relevantNodeBudget) || 1200) * (reminisce ? 1 + REMINISCE_EXTRA : 1));
    let nodes = 0;
    let nodeTokens = 0;
    for (const r of ranked) {
        if (r.item.kind === 'node') {
            if (nodes >= nodeMax) { why?.skip.set(r.item.hash, nodeMax ? `옛 요약은 ${nodeMax}개까지` : '옛 요약은 기억 블록에 이미 들어 있음'); continue; }
            let cost = estTokens(r.item.display);
            if (nodeTokens + cost > nodeBudget) {
                if (nodes) { why?.skip.set(r.item.hash, `옛 요약 토큰 예산(${nodeBudget}) 넘음`); continue; }
                // One summary longer than the whole budget is cut at a sentence end.
                const keep = Math.max(200, Math.floor(r.item.display.length * nodeBudget / cost));
                const cut = r.item.display.slice(0, keep);
                const end = cut.search(/[.!?。…][^.!?。…]*$/);
                r.item = { ...r.item, display: `${cut.slice(0, end > keep * 0.5 ? end + 1 : keep)}…` };
                cost = estTokens(r.item.display);
            }
            picked.push(r);
            nodes++;
            nodeTokens += cost;
            continue;
        }
        if (count >= maxItems) { why?.skip.set(r.item.hash, `개수 한도(${maxItems}개) 넘음`); continue; }
        if (r.item.kind === 'raw' && usedRaw.some(([a, b]) => r.item.from <= b + 1 && r.item.to >= a - 1)) { why?.skip.set(r.item.hash, '바로 옆 원본 대사가 이미 뽑힘'); continue; }
        if (forTurn && r.item.kind === 'archive' && saidInBlock(r.item)) { why?.skip.set(r.item.hash, '기억 블록에 이미 같은 내용이 있음'); continue; }
        if (nearDuplicate(r.item, picked)) { why?.skip.set(r.item.hash, '이미 뽑힌 회상과 거의 같은 내용'); continue; }
        let cost = estTokens(r.item.display);
        // v2.8.40: the first one went in whole, however long it was.
        if (!count && cost > maxTokens) {
            const limits = r.item.display.match(/ \((?:known only by|due): [^()]*\)$/)?.[0] || '';
            const body = r.item.display.slice(0, r.item.display.length - limits.length);
            r.item = { ...r.item, display: endAtSentence(body.slice(0, Math.max(80, Math.floor(body.length * maxTokens / cost)))) + limits };
            cost = estTokens(r.item.display);
        }
        if (count && tokens + cost > maxTokens) { why?.skip.set(r.item.hash, `토큰 예산(${maxTokens}) 넘음`); continue; }
        picked.push(r);
        count++;
        tokens += cost;
        if (r.item.kind === 'raw') usedRaw.push([r.item.from, r.item.to]);
    }
    picked.sort((a, b) => (a.item.from ?? 0) - (b.item.from ?? 0));
    const out = { results: picked, dense, reminisce, named: named.map(x => memberNames(x.member)[0]), smallTalk, sentences: sentences.length, reranked };
    if (why) {
        const pickedSet = new Set(picked.map(r => r.item.hash));
        out.explain = {
            left: why.left,
            dropped: ranked.filter(r => !pickedSet.has(r.item.hash)).slice(0, 12)
                .map(r => ({ item: r.item, score: r.score, reason: why.skip.get(r.item.hash) || (cool(r.item) < 1 ? '최근 답변에 넣었거나 답변이 이미 말함' : '점수가 낮음') })),
            gated: why.gated.slice(0, 6).map(item => ({ item, reason: '지금 대화와 겹치는 말이 없음(이름만 겹침)' })),
            gatedCount: why.gated.length,
            maxItems, maxTokens,
        };
    }
    return out;
}

// v2.8.17: two recalls that say nearly the same thing (an event and the summary line it came
// from, the same moment noted twice) only spend the budget twice. Research on diversity in
// retrieval (MMR and later work) finds it helps when the candidates repeat each other and can
// hurt otherwise, so only near-copies of the same moment are dropped: notes about the same
// messages that share most of their words. Two different days told in similar words both stay.
const NEAR_DUP_SHARE = 0.5;
function nearDuplicate(item, picked) {
    if (!Number.isInteger(item.from)) return false;
    const a = docTokens(item).tf;
    if (a.size < 6) return false;
    for (const r of picked) {
        if (r.item.kind === 'node' || !Number.isInteger(r.item.from)) continue;
        if (item.from > (r.item.to ?? r.item.from) || (item.to ?? item.from) < r.item.from) continue;
        const b = docTokens(r.item).tf;
        if (b.size < 6) continue;
        let both = 0;
        for (const t of a.keys()) if (b.has(t)) both++;
        if (both / (a.size + b.size - both) >= NEAR_DUP_SHARE) return true;
    }
    return false;
}

// v2.8.34: an old note whose content still stands in the memory block (as a summary, a fact or a
// setup) was sent a second time as "a moment from earlier".
const SAID_SHARE = 0.6;
function saidInBlock(item) {
    const own = docTokens(item).tf;
    if (own.size < 6) return false;
    return (macroTexts.main || '').split('\n').some(line => {
        if (line.length < 20) return false;
        const there = new Set(tokenize(line));
        let both = 0;
        for (const t of own.keys()) if (there.has(t)) both++;
        return both / own.size >= SAID_SHARE;
    });
}

function recallText(results, { noInput = false } = {}) {
    if (!results.length) return '';
    const label = { event: 'event', archive: 'earlier note', raw: 'original dialogue', node: 'earlier summary' };
    const last = (ctx().chat?.length || 1) - 1;
    const ago = (to) => {
        if (!(to >= 0)) return '';
        const n = last - to;
        return n >= 40 ? `, about ${Math.round(n / 10) * 10} messages ago` : '';
    };
    const lines = results.map(({ item }) => {
        const where = rangeLabel(item.from ?? -2, item.to ?? item.from ?? -2);
        return `- [${label[item.kind]}, ${where}${ago(item.to ?? item.from)}${item.when ? `, in-story ${item.when}` : ''}] ${item.display.replace(/\n+/g, ' / ')}`;
    });
    return [
        '<recalled_memories>',
        ...(noInput ? ['There is no new message from the user this turn: carry on directly from the latest message in the conversation, in the same scene, mood and topic. Nothing below is a cue to change the scene or go back to an earlier one. If other instructions in this prompt set out what happens next, follow them.'] : []),
        'Moments from earlier in this story that may be relevant right now. They already happened, some of them long ago: compare their in-story time with the current one and treat them as that far in the past; use them for facts and continuity only where they fit, and do not mention this list. Most replies need none of them: do not work them in as reminiscence, flashbacks or comparisons ("like that time years ago") unless the current scene is actually about that moment, and never bring the same past moment up again and again. They are reference notes, not a style guide: write in the current voice of the conversation, and never copy their wording, phrasing or recurring expressions.',
        ...lines,
        '</recalled_memories>',
    ].join('\n');
}

