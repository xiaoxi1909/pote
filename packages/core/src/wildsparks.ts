import { randomUUID } from "node:crypto";
import { z } from "zod";
import { callStructured, isProviderConfigured, type ModelProvider } from "./ai.js";

// ---------------------------------------------------------------------------
// Wild Spark Blind-Box v12 ("野火种盲盒 · 主角规则先行").
// v12 (72-novel report calibration, spec Sec.20/21): a TRUE brainhole is a
// protagonist-only rule sentence + a half-rule limit + a repeatable loop.
// Seeds freeze those three fields first (shell/UI is NOT the brainhole);
// the ledger is demoted to a one-line borrowed genre base + inspiration-layer
// expansion; the critic scores five dimensions, not single rarity.
// Diagnosis (12-book teardown): benchmark premises are RELATIONSHIP designs
// (protagonist seat x world rule x witness), costs denominated in identity /
// secrets / opportunity — never body parts. v8 cards inverted this: a
// grotesque body-craft object first, world bolted on. v9 freezes a six-field
// world ledger BEFORE any card exists (world order runs without protagonist,
// double-sided rule, witness, monotonically-growing asset ledger, opponent
// self-interest, protagonist seat), then derives cards from the ledger, then
// an independent critic audits ledger coherence + the 100-chapter Q1-Q4 gate.
// Taxonomy constants stay exported for UI genre guides / soft preferences only.//
// Synthesized from real serialized benchmark novels:
//   - 《大荒修仙，一天获得一年修为》 (直给爽感 · 6万在读)
//   - 《武道通神：功法必生神级词条》 (繁殖型外挂 + 情感债 · 连载5.7万在读)
//   - 《签到唯一超脱境，你随意，我无敌》 (满级轻蔑反杀 + 永恒信息差 · 7万在读/125万字)
//
// Key design:
// 0. v7 引擎优先: 每条火种必须先给出 engine/cost/escalationAxis 三件套，
//    责编四问任一不过即毙（见 CRITIC_SYSTEM_V8），杜绝"画面炸但主角是观众"的废卡。
// 1. 11 distinct Emotion Engines (incl. 恩断义绝/后悔打脸 from Book #10!).
// 2. 3 co-equal Brainhole Modes (繁殖型外挂 / 直给爽感派 / 奇观公理反转) so
//    the critic stops killing high-demand mass-appeal爽文 hooks as "too simple".
// 3. Strict taxonomy: 玄幻脑洞 (umbrella) ⊃ 仙侠修真 (subset).
// 4. Every spark carries a playable Day-1 `firstAction` handle.
// ---------------------------------------------------------------------------

export interface EmotionEngineOption {
  key: string;
  label: string;
  desire: string;
}

export const EMOTION_ENGINES: readonly EmotionEngineOption[] = [
  { key: "underdog_rise", label: "苦难逆袭", desire: "吃过的苦、受过的轻视，每一分都百倍算数，让家人/自己彻底翻身" },
  { key: "invincible_flex", label: "满级碾压", desire: "别卷了别熬了，受够窝囊气后摊牌无敌，看瞧不起我的人傻眼" },
  { key: "arbitrage_loot", label: "捡漏暴富", desire: "全场都看走眼扔掉的废品/冷门，我一眼看出天大价值狂赚信息差" },
  { key: "accidental_god", label: "躺平迪化", desire: "我只想混日子图省事，身边人却越脑补越把我当成绝世高人供着" },
  { key: "cautious_safe", label: "苟道稳健", desire: "外界血雨腥风，我躲在安全区里稳稳叠满十成底牌，熬死所有强敌" },
  { key: "puppet_master", label: "幕后操盘", desire: "世界是我的沙盘，暗中放出规则/马甲/传闻，看天下大势力替我打工" },
  { key: "secret_truth", label: "解谜黑幕", desire: "不对劲！习以为常的规则背后藏着一个让人头皮发麻的真相" },
  { key: "fierce_protect", label: "护短救赎", desire: "平时嘴毒抠门怕麻烦，但谁敢碰我护着的人就当场掀桌" },
  { key: "absurd_comedy", label: "搞怪整活", desire: "一本正经用离谱歪理把正经大场面玩崩，爽里带笑让人停不下来" },
  { key: "rival_chess", label: "宿敌智斗", desire: "旗鼓相当的聪明人互踩底线、互相算计又被迫绑在同一条船上" },
  { key: "regret_cutoff", label: "恩断义绝", desire: "你嫌我不够好、白眼狼背刺？我连本带利撤回一切转头扶对的人起飞，让你看着自己越过越惨" },
] as const;

export interface BrainholeModeOption {
  key: string;
  label: string;
  rule: string;
}

export const BRAINHOLE_MODES: readonly BrainholeModeOption[] = [
  {
    key: "generative",
    label: "繁殖型外挂",
    rule: "规则极简但能不停生出新花样（每换一门新功法/新物品/新敌人/新职业，就随机或定向诞生一条全新机制/词条/权限），天然耐写 100 万字",
  },
  {
    key: "instant_payoff",
    label: "直给爽感派",
    rule: "零理解门槛，书名/一句话就能让普通读者 1 秒懂并暗爽（如稳稳积累、反差暴涨、满级藏拙制造永恒信息差），同时埋好至少 1 个防通胀的多用途或代价钩子",
  },
  {
    key: "axiom_wonder",
    label: "奇观公理反转",
    rule: "轻轻拧歪一条人人深信不疑的世界底层常识，画面震撼、记忆点拉满，且必须给出主角第 1 天就能上手占便宜/破局的具体玩法",
  },
] as const;

/**
 * 题材子范式包：一个子世界的底座（力量体系一句话 + 稀缺节点种子）。
 * 大类（如玄幻脑洞）只给方向，节点推导必须落到某个子包底座里进行；
 * 子包之间节点不互通（宗门修仙的灵根节点不搬到御兽世界）。
 * 种子仍只是启发、不是清单上限：节点须运行时从子包底座现场推导。
 */
export interface GenreSubPack {
  id: string;
  name: string;
  /** 力量体系/世界规则一句话：这个子世界靠什么变强、什么决定地位。 */
  powerSystem: string;
  /** 稀缺节点种子（三元组简述：稀缺物——垄断者——普通人铁律），仅为示例。 */
  scarcitySeeds: readonly string[];
  notThis?: string;
}

export interface GenreSparkEngine {
  genre: string;
  corePleasure: string;
  worldFeel: string;
  notThis: string;
  motifs: readonly string[];
  /**
   * 底座稀缺节点种子示例（三元组简述：稀缺物——垄断者——普通人铁律）。
   * 仅为启发、不是清单上限：节点开放无限，生成时须从题材底座现场推导新的，
   * 禁止只复述种子。种子只示范"节点长什么样"（真稀缺、被垄断、普通人被锁死）。
   */
  scarcitySeeds?: readonly string[];
  /** 子范式包（大类之下）：如玄幻脑洞的子世界范式。未指定题材细项时由生成侧轮转下发。 */
  subPacks?: readonly GenreSubPack[];
}

export const GENRE_SPARK_ENGINES: Record<string, GenreSparkEngine> = {
  都市脑洞: {
    genre: "都市脑洞",
    corePleasure: "现代生活零门槛代入 + 极端身份/行为错位（“你管这叫X？”/反常骚操作）+ 见证者当场破防（直播弹幕/执法记录仪/围观群众），笑点与爽点双倍炸开",
    worldFeel: "学校教室、夜市摊、派出所、医院、职场、相亲局、高楼地铁、手机直播——100% 国民熟悉场景",
    notThis: "不要写成修仙宗门、异界大陆，也不要强行硬凑没人关心的枯燥流程/职场算账",
    scarcitySeeds: ["编制与稳定收入被体制垄断，普通人下岗即断流", "学历出身决定入场资格，寒门够不着", "流量被平台算法垄断，素人曝光靠施舍", "时间被工时买断，休息即没钱"],
    motifs: [
      "极端身份/年龄错位闯进严肃成年人场合",
      "反常规骚操作（如主动报警/自曝/反向投降）",
      "直播间/弹幕/执法记录仪下的全民见证破防",
      "上交国家/借助庞大机器把小店放大成大国底牌",
      "普通日常职业里藏着的离谱神级技能",
      "钱财、账目、运气与交易规则的歪门套利",
      "城市折叠空间与夜间异常规矩",
      "科技、AI、数据与现实逻辑错位",
      "捡漏、二手市场与鉴定错位",
      "记忆读写、遗憾执念变成可交换实物",
      "社交关系、谎言与好感度的具现",
      "隐藏满级大佬被当成小透明/奇葩",
      "身体小毛病变超能力的日常错位",
      "把职业工具用出离谱神效",
      "老物件/旧手机里的执念作祟",
      "吵架嘴炮具现化为真实伤害",
    ],
  },
  都市高武: {
    genre: "都市高武",
    corePleasure: "霓虹都市底下的高燃超凡厮杀/武道异能体系 + 极简却能无限进化的狠外挂（带前置条件或“好/坏消息”双面限制）+ 强敌互拼智斗与高光战斗爽",
    worldFeel: "高三教室与高考武考、里世界/暗巷厮杀、灵术师/武者学院、异兽裂缝、财阀/官方镇魔局、人气直播或战力榜见证（既有都市烟火气，又有拳拳到肉的高燃张力）",
    notThis: "不要退化成纯粹无战力的日常情景喜剧，也不要写成古装修真宗门/飞升台",
    scarcitySeeds: ["武道天赋与气血上限天生定死，觉醒测试定终身", "高阶功法与修炼资源被财阀和镇魔局垄断，散修买不到", "战力等级与战功由官方定级分配，普通人拼命也升不上去"],
    motifs: [
      "能力/概念级外挂（有严苛前置条件，但一旦触发无解）",
      "黑暗森林式的超凡者狩猎与捡漏",
      "主角被错判为反派/废材/炮灰后的反向破局",
      "都市校园武考/觉醒测试里的跨维碾压",
      "弹幕/观战榜/官方人气机制带来的生死博弈",
      "多体系混战（灵术/武道/机械/规则系）互踩漏洞",
      "异兽/灾厄禁区与城市防线的生死拉锯",
      "战斗中临场适应、抄作业、解析对手招式",
      "副作用/寿命/理智代价驱动的疯批打法",
      "弱者借规则与信息差反杀高阶强敌",
      "隐藏在普通城市职业里的顶级武者/猎人",
      "每杀一敌/每学一术就衍生出全新词条或形态",
      "身体当场异变进化边打边长",
      "借敌人招式反杀并留痕升级",
      "城市地标当武器与阵眼",
      "燃烧寿命换爆发并留后遗症",
    ],
  },
  玄幻脑洞: {
    genre: "玄幻脑洞",
    corePleasure: "包罗万象的东方/异界奇观 + 力量/词条/规则/神魔/宗门/王朝/禁区等任一维度的脑洞与爽赢升级",
    worldFeel: "玄幻是大类（包含仙侠修真只是其一支）——既可以写宗门、飞升、丹符剑修、武馆练体、家族崛起，也可以写王朝军团、古老神魔、血脉异兽、禁区遗迹、序列职业、深渊海国；同批光谱铺开，别全扎堆同一个意象",
    notThis: "不要把现代职场段子（PPT/罚款/朋友圈/麻将）硬糊上去；不要整批大半都在重复同一个意象（如全员飞升）",
    scarcitySeeds: ["寿元由境界定死，天道垄断，凡人八十岁锁死", "天赋灵根天生不可改，仙门垄断入学资格", "修炼速度等于天赋乘资源乘苦功，没资源没师承寸步难行", "战力等级差一级压死人，境界是铁律", "功法丹药被宗门世家垄断，散修买不到也学不了"],
    subPacks: [
      { id: "sect", name: "宗门修仙", powerSystem: "灵根定资质，功法丹药按门内品级配给，境界即地位", scarcitySeeds: ["【资格锁】入门灵根由仙门测灵定死，无根者永世无缘仙道｜撬点：测灵碑判定那一瞬（碑只认气机不认人）", "【配给价格锁】功法丹药按内门品级配给，外门弟子买不到也学不了｜撬点：配给发放的核验环节（领了才能学，先给后记名）", "【数量名额锁】筑基丹名额由长老会分配，散修攒百年也排不上号｜撬点：名额递补空档（有人陨落或放弃时名额悬空）", "【时间寿元锁】寿元随境界增长，凡人八十岁锁死，修士才有长生资格｜撬点：沉睡充能与境界结算的规则缝隙（活过的岁月可重新计价）"], notThis: "不要写成王朝军阀与江湖门派争霸" },
      { id: "dynasty", name: "武道王朝", powerSystem: "气血与武道境界定战力，军功册与官身定地位", scarcitySeeds: ["【等级压制锁】武道境界靠气血苦练与药材堆积，穷人练一辈子摸不到炼皮门槛｜撬点：武馆试炼与军中实战的越级核验（战绩可直接记功跳级）", "【配给价格锁】军功爵位由朝廷兵部定级核发，兵卒拼命也升不上去｜撬点：战报见证与火纹核验环节", "【配给价格锁】边关粮饷被将领克扣，士卒饿着肚子打仗｜撬点：粮草押运交接的亏空差额", "【配给价格锁】武馆功法按银钱售卖，流民连一本桩功都买不起｜撬点：功法抄本的传抄环节（卖的是原本不是抄本）"], notThis: "不要写成修仙宗门的灵根丹药体系" },
      { id: "family", name: "家族修仙", powerSystem: "血脉浓度定天赋，族产功法按嫡庶辈分分配", scarcitySeeds: ["【资格锁】血脉决定灵根强弱，庶支子弟天赋被出生定死｜撬点：祠堂血脉认亲测试（返祖者可被重新定级）", "【配给价格锁】族库功法丹药按嫡庶辈分分配，外房子弟分不到｜撬点：族长裁量与年终分红的账目环节", "【配给价格锁】家族灵田产出归族库，旁支散修想分一杯羹无门｜撬点：灵田地脉认契的经手环节", "【归属锁】旁支子弟族谱无名，争产时连祠堂都进不去｜撬点：族谱落名与认祖归宗的仪式环节"], notThis: "不要写成现代公司股权与职业经理人那套" },
      { id: "beast", name: "御兽召唤", powerSystem: "契约位数量天生定死，兽核与进化配方决定战力上限", scarcitySeeds: ["【数量名额锁】契约位天生定死，普通人只能带一只低阶兽｜撬点：契约兽死亡腾出的空位（被继承而非新开）", "【配给价格锁】高阶兽核与进化材料被世家和御兽宗垄断，散人买不起｜撬点：猎杀队分赃与兽核鉴定环节", "【资格锁】幼兽资质天生分三六九等，平民捡不到神兽蛋｜撬点：觉醒与进化试炼的临场变异判定", "【信息秘藏锁】进化配方被宗门秘藏，试错一次就兽死人亡｜撬点：配方试错的记录与残页流转环节"], notThis: "不要写成宠物养成日常，契约必须绑生死与战力" },
      { id: "lord", name: "领主种田", powerSystem: "领地法则与资源田产量定上限，领主印信由王朝册封", scarcitySeeds: ["【配给价格锁】领地资源田产量天生有上限，无地者寸步难行｜撬点：领地法则的丰收结算环节（产量按什么计价）", "【数量名额锁】流民人口被各地势力圈占，招不到人就种不了地｜撬点：流民入册与安顿的经手衙门", "【配给价格锁】商路关税被大势力把持，小领主卖粮先被抽三成｜撬点：过关文牒与商队结伴通行环节", "【资格锁】领主印信由王朝垄断，自封者不被承认｜撬点：旧印失落与继承认主的册封空档"], notThis: "不要写成纯经营账本流水，产量与人口必须咬合生死存亡" },
      { id: "forbidden", name: "禁区神魔", powerSystem: "禁区准入由古老规则定死，香火神位与遗蜕是力量的源头", scarcitySeeds: ["【资格锁】禁区准入由古老规则定死，进错一步即死无全尸｜撬点：规则只认祭品、血脉、旧神名号等门槛物件", "【配给价格锁】香火神位被旧神庙宇垄断，信徒分不到神力｜撬点：神庙分香与神力回馈的账目环节", "【配给价格锁】上古遗蜕与神血被大能葬地封存，后人挖不到也用不了｜撬点：葬地封印的定期开启与看守交接", "【等级压制锁】神魔残响吞噬理智，靠近者不是疯就是死｜撬点：残响只吞直视者，听觉与文字隔层传递的缝隙"], notThis: "不要写成探险旅游打卡，禁区必须咬人" },
      { id: "honghuang", name: "洪荒神话", powerSystem: "天道至高，圣人执掌大道，功德气运定成败，量劫清算众生", scarcitySeeds: ["【配给价格锁】紫气功德由天道分配，圣人把持，凡人攒万年也撞不开仙门｜撬点：功德按因果结算的见证环节（谁见证谁被记）", "【数量名额锁】圣人之位有数，成圣名额被道祖与圣人们瓜分，准圣熬死也排不上｜撬点：量劫轮回的空位递补（圣人陨落或退位时）", "【配给价格锁】先天灵宝出世即被大能盯上，散修捡漏即结死仇｜撬点：灵宝择主与出世地气运流向", "【等级压制锁】量劫降临众生入劫，修为再高也逃不过天道清算｜撬点：量劫只认因果沾边者，未沾因果者可避劫", "【信息秘藏锁】盘古传承与开天功法只此一份，巫妖两族垄断余泽｜撬点：传承余泽的残片流落环节"], notThis: "不要写成低武江湖，圣人天道量劫的尺度必须在" },
      { id: "zhutian", name: "诸天无限", powerSystem: "主神空间发布任务，轮回者靠兑换与剧情世界资源变强，失败即抹杀", scarcitySeeds: ["【配给价格锁】奖励点与支线剧情被主神垄断，普通轮回者十世也换不起高阶兑换｜撬点：任务结算与兑换权限的衔接环节（支线可被抢先完成）", "【等级压制锁】任务世界失败即抹杀，难度由主神定死，弱者没有选择权｜撬点：任务规则的字面漏洞（完成条件如何判定）", "【信息秘藏锁】剧情世界走向被资深者垄断，新人如无根之萍步步是坑｜撬点：新人接触剧情人物的随机窗口", "【数量名额锁】复活道具与名额极少，死一次就永久出局｜撬点：团战胜利分配与道具掉落环节"], notThis: "不要写成本土宗门升级流，任务与兑换的系统逻辑必须在" },
      { id: "sequence", name: "序列职业", powerSystem: "序列即阶梯，魔药配方与扮演守则决定晋升，职业传承被教会与家族把持", scarcitySeeds: ["【配给价格锁】序列晋升靠魔药配料，低序列者可望不可即｜撬点：配料黑市与残料回收环节", "【等级压制锁】消化魔药必须扮演守则，演不像就疯或死｜撬点：守则的判定者是人群认知（演给谁看谁说了算）", "【资格锁】高级职业传承被教会与大贵族把持，平民无门｜撬点：传承考核的替补与空缺递补", "【配给价格锁】晋升高阶的材料被官方与黑市操盘，价格翻十倍也买不齐｜撬点：材料产地直供与走私渠道"], notThis: "不要套修仙灵根丹药那套，序列守则与疯狂风险必须在" },
      { id: "gaowu", name: "高武学院", powerSystem: "灵气复苏全民习武，武考与气血检测决定升学，武馆世家垄断功法资源", scarcitySeeds: ["【资格锁】气血与天赋在武考一测定终身，寒门子弟分数不够就无缘武大｜撬点：武考复核与特招、战力实测的后门通道", "【配给价格锁】高阶功法与异兽肉被武馆和世家垄断，散修买不起养不起｜撬点：武馆体验课与残缺功法的传授环节", "【配给价格锁】武者等级由官方认证，黑户武者战力再强也不被承认｜撬点：黑市战绩认证与地下擂台的见证环节", "【数量名额锁】城外禁区猎杀名额与积分由武道协会分配｜撬点：积分兑换与临时替补名额"], notThis: "不要写成古代宗门，武考检测与官方定级必须在" },
      { id: "wasteland", name: "废土猎兽", powerSystem: "废土辐射与异兽横行，能变强的只有猎人与进化者，物资配给决定生死", scarcitySeeds: ["【配给价格锁】干净水粮与安全屋被避难所势力垄断配给｜撬点：配给站的损耗与黑市倒卖环节", "【资格锁】进化药剂与异兽晶核被城主府把持，普通人等死｜撬点：药剂试药人招募与残次品流出环节", "【等级压制锁】辐射区锁死普通人的活动半径，离开墙根即死｜撬点：辐射值的临界带与防护服的缝隙环节", "【数量名额锁】进入深层废土的名额与资格由猎人公会分配｜撬点：猎人队减员后的替补空位"], notThis: "不要写成田园种田，辐射与猎杀必须咬合生死" },
      { id: "longevity", name: "长生苟道", powerSystem: "修仙求长生，藏拙苟活者靠熬时间与攒资源熬死强敌，暴露即被收割", scarcitySeeds: ["【时间寿元锁】寿元由境界定死，苟道者只能省着用、熬着等｜撬点：延寿丹药与沉睡充能的规则缝隙", "【资格锁】暴露天才即被大势力盯上收割，木秀于林先死｜撬点：大势力收割天才的筛选与招募环节（可被误判藏拙绕过）", "【配给价格锁】灵田洞天被宗门世家圈占，散修无地种药活命｜撬点：洞天外溢灵气与无主荒地的开垦环节", "【等级压制锁】渡劫要灵材护法与功德，穷散修渡劫九死一生｜撬点：渡劫护法与借劫淬体的功德抵偿环节"], notThis: "不要写成热血打脸流，藏拙与暴露代价必须在" },
    ],
    motifs: [
      "武道/修炼/功法的词条与规则变异",
      "时间、寿元、熟练度与逆向积累机制",
      "血脉、图腾、种族与异兽的奇异进化",
      "神明、信仰、香火与祭祀规则的反转",
      "禁区、灾厄生态与诡异遗迹的生存法则",
      "王朝军团、边关战争与王权代价",
      "宗门、师承、收徒或飞升机制的新鲜玩法（同批最多占1-2席）",
      "古器、骸骨、废品捡漏与异宝意志",
      "英灵、历史残影与旧日大能的暗面",
      "黑市、佣兵、异族商路与禁忌贸易",
      "天灾纪元、日月季节的异界法则",
      "隐世/满级主角与世人认知错位",
      "药道、毒理、炼丹与副作用反利用",
      "契约、御兽、召唤与共生反噬",
      "序列、职业、转职与邪门进阶路径",
      "大陆折叠、古战场遗骸与秘境规则",
      "气运、命格、天机算卦与代价交易",
      "阵法、机关、傀儡与铸造异变",
      "身体部位/血肉当资源交易与异变",
      "时间残片与回溯残响的套利",
      "空间折叠与随身领地扩张",
      "梦境深潜与梦中规则寄生",
      "声音/姓名/影子的抵押借贷",
      "天气与季节当武器操控",
      "尸骸/遗蜕拼装出的新形态",
      "谎言与誓言具现化后的反噬",
    ],
  },
  仙侠修真: {
    genre: "仙侠修真",
    corePleasure: "玄幻之下的专属子分支：求长生、问大道、因果债偿、宗门/散修与仙凡之隔的清冷余韵与烟火诡谲（有仙气、有宿命、有人情冷暖）",
    worldFeel: "山海志怪、古老坊市、散修棚户、宗门古观、剑修红尘、符箓阵道、香火阴神、仙凡界线（不包含西幻骑士/序列职业/异界机械等非修真玄幻元素）",
    notThis: "不要满嘴现代互联网烂梗（PPT/KPI/打卡/微信），不要跑去写非修真的西幻/序列/巨舰，也不要整批扎堆只写飞升台或测灵石",
    scarcitySeeds: ["寿元长生由大道与境界定死，仙凡有别够不着", "因果债与天劫不可逃，欠债必还", "师承洞天被大宗垄断，散修无根无门寸步难行", "天地灵气枯竭后资源归零，弱肉强食"],
    motifs: [
      "长生的真实代价与人性渐失",
      "因果债务、许愿还愿与替死契约",
      "山海精怪、古木邪祠与人间香火",
      "散修底层烟火气与残缺古术",
      "师徒、道侣、同门之间难解的执念",
      "丹毒、符纹、阵眼里的邪门道韵",
      "仙凡隔阂与凡人视角下的诡异仙门",
      "剑道、心魔、问心劫里的反常真意",
      "寿元买卖、转世残魂与旧日故人",
      "没落宗门、护山老祖与薪火传承",
      "借假修真、窃取天机与伪装成仙",
      "天地灵气枯竭或变质后的修仙百态",
      "道心裂痕与心魔分身的博弈",
      "借天劫淬炼肉身与法宝",
      "凡人香火供养反哺修行",
      "残破洞天随身小世界经营",
    ],
  },
  悬疑灵异: {
    genre: "悬疑灵异",
    corePleasure: "日常里的毛骨悚然、规则诡异感、层层抽丝剥茧的智斗与求生压迫",
    worldFeel: "夜班场所、老旧村落、凶宅遗物、民俗禁忌、城市怪谈、档案卷宗",
    notThis: "不要写成无厘头搞笑，也不要只丢一句听不懂的空洞谜语",
    scarcitySeeds: ["关键证据被藏匿者垄断，死者不会开口", "真相被旧档封存，普通人查不到够不着", "生死隔绝，活人够不着亡者世界的信息"],
    motifs: [
      "失踪与多出来的那个人",
      "老宅、祠堂与被篡改的族谱",
      "夜班规则与活人看不见的班表",
      "遗物、旧照片与重复出现的死因",
      "记忆漏洞与自我怀疑",
      "民俗禁忌背后的真实庇护逻辑",
      "凶案现场不合常理的时间或证物",
      "封闭空间里的猜忌与替身",
    ],
  },
  科幻末世: {
    genre: "科幻末世",
    corePleasure: "高概念压迫感、资源与文明重启、硬核脑洞与人类底线抉择",
    worldFeel: "避难所、废土车队、轨道空间站、生态穹顶、AI城邦、星舰残骸",
    notThis: "不要套成披着科幻皮的古装宗门",
    scarcitySeeds: ["生存物资与能源被避难所势力垄断分配", "进化药剂与资格被城邦垄断，普通人等死", "辐射灾变环境锁死普通人的活动半径"],
    motifs: [
      "人类记忆与意识备份的伦理错位",
      "AI与人类的反向驯化关系",
      "末世稀缺资源的新货币形态",
      "时间异常、信号延迟与跨时代联络",
      "变异生态与人类退化或异化",
      "避难所阶层与谎言维系的文明",
    ],
  },
  历史架空: {
    genre: "历史架空",
    corePleasure: "真实质感、权谋博弈、草根翻盘与鲜活群像烟火气",
    worldFeel: "王朝更迭、边关军镇、科举官场、市井漕运、世家门阀",
    notThis: "不要写得像无脑背历史课本或小学生过家家",
    scarcitySeeds: ["土地粮食被世家门阀垄断，百姓歉收即饿死", "科举官位被门阀把持，寒门够不着", "军功爵位由朝廷定级，兵卒拼命也升不上去"],
    motifs: [
      "王朝暗账、粮饷与边关危局",
      "科举舞弊、门阀博弈与寒门突围",
      "市井奇技、商帮垄断与盐铁暗战",
      "皇陵密档、替身皇帝与史官春秋笔",
      "荒年救灾、流民起事与乱世秩序",
    ],
  },
  轻喜剧日常: {
    genre: "轻喜剧日常",
    corePleasure: "活色生香的人设反差、嘴毒心软的日常碰撞、让人会心一笑的温暖小荒诞",
    worldFeel: "合租小院、老街店铺、校园社团、奇葩邻里、创业小队",
    notThis: "不要硬拗生硬网络段子",
    scarcitySeeds: ["房租工资被市场和老板定价，月光族喘不过气", "面子人情被熟人圈子垄断，社恐够不着场面"],
    motifs: [
      "极度反差的人设被迫同居或搭档",
      "小误会滚成全街围观的大场面",
      "嘴上最抠最损、实际最护短的日常",
      "一本正经干一件极不靠谱的小事",
      "动物与邻里视角下的奇葩人类观察",
    ],
  },
};

export interface WildCollision {
  index: number;
  genre: string;
  /** Motif dimension (kept as `anchor` for deduplication compatibility) */
  anchor: string;
  /** Brainhole mode label (e.g. 繁殖型外挂 / 直给爽感派 / 奇观公理反转) */
  twist: string;
  /** One of the 10 Emotion Engines label (e.g. 满级碾压 / 捡漏暴富 / 苦难逆袭) */
  tone: string;
  emotionDesire: string;
  brainholeRule: string;
}

export interface WildSpark {
  id: string;
  genre: string;
  spark: string;
  hookLabel: string;
  /** One crisp playable protagonist handle / Day-1 action */
  firstAction: string;
  /** Emotion engine tag (from the 10 Emotion Engines) */
  tone: string;
  /** Brainhole engine type (繁殖型外挂 / 直给爽感派 / 奇观公理反转) */
  brainholeType: string;
  anchor: string;
  twist: string;
  /** 可用性总分（1-10，沿用字段名）：100 章四问全过才允许 ≥6 */
  freshnessScore: number;
  /** v7 引擎三件套：账本在主线日常中进账 + 主角经营选择驱动的循环 */
  engine: string;
  /** v7 代价：触发条件 + 可视化损失（随升级变重） */
  cost: string;
  /** v7 升级轴：至少两级的新地图/新层级 */
  escalationAxis: string;
  /** v9 世界账本六项（先于卡面冻结） */
  worldOrder: string;
  boon: string;
  bane: string;
  witness: string;
  assetLedger: string;
  opponentInterest: string;
  seat: string;
  /** v12 真脑洞三件套（种子阶段冻结）：主角规则句 / 半条限制 / 重复循环 */
  brainholeRule: string;
  ruleType: string;
  halfRule: string;
  repeatLoop: string;
  originPath: string;
  /** 改写节点（种子阶段冻结）：子范式·稀缺物——垄断者——铁律｜撬点：经手环节或边界。 */
  node?: string;
  /** v12 五维分：秒懂度 / 独占主动度 / 半条限制张力 / 长线稳定性 / 市场参考 */
  understandScore: number;
  agencyScore: number;
  limitScore: number;
  stabilityScore: number;
  marketScore: number;
  /** @deprecated compat alias = understandScore */
  noveltyScore: number;
  /** @deprecated compat alias = stabilityScore */
  longevityScore: number;
  verdict: string;
  killed: boolean;
}

export interface WildSparkResult {
  fresh: WildSpark[];
  killed: WildSpark[];
  providerName: string;
  model: string;
  generatedAt: string;
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

function resolveEngine(genre: string): GenreSparkEngine {
  return (
    GENRE_SPARK_ENGINES[genre] ??
    (genre.includes("高武")
      ? GENRE_SPARK_ENGINES["都市高武"]!
      : genre.includes("玄幻")
        ? GENRE_SPARK_ENGINES["玄幻脑洞"]!
        : genre.includes("仙侠") || genre.includes("修真")
          ? GENRE_SPARK_ENGINES["仙侠修真"]!
          : GENRE_SPARK_ENGINES["都市脑洞"]!)
  );
}

/**
 * @deprecated v8: slot pre-assignment removed from generation (kept for
 * compatibility with existing imports/tests). See generateWildSparks.
 * Pure deterministic slot planner:
 * - Strictly honors genre taxonomy (玄幻脑洞 ⊃ 仙侠修真).
 * - Rotates across all selected Emotion Engines (10 total) & all 3 Brainhole Modes.
 * - Assigns a distinct motif per slot inside each genre so sparks never cluster.
 */
export function rollWildCollisions(
  genres: string[],
  count = 15,
  avoidAnchors: string[] = [],
  emotionKeys?: string[],
  brainholeModeKeys?: string[],
): WildCollision[] {
  const activeGenres =
    genres.length > 0 ? genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const selectedEmotions =
    emotionKeys && emotionKeys.length > 0
      ? EMOTION_ENGINES.filter(
          (e) => emotionKeys.includes(e.key) || emotionKeys.includes(e.label),
        )
      : [...EMOTION_ENGINES];
  const activeEmotions =
    selectedEmotions.length > 0 ? selectedEmotions : [...EMOTION_ENGINES];

  const selectedModes =
    brainholeModeKeys && brainholeModeKeys.length > 0
      ? BRAINHOLE_MODES.filter(
          (m) => brainholeModeKeys.includes(m.key) || brainholeModeKeys.includes(m.label),
        )
      : [...BRAINHOLE_MODES];
  const activeModes =
    selectedModes.length > 0 ? selectedModes : [...BRAINHOLE_MODES];

  const avoidSet = new Set(avoidAnchors.map((a) => a.trim()).filter(Boolean));
  const usedByGenre = new Map<string, Set<string>>();
  const shuffledEmotions = shuffle(activeEmotions);
  const shuffledModes = shuffle(activeModes);
  const out: WildCollision[] = [];

  for (let i = 0; i < count; i++) {
    const g = activeGenres[i % activeGenres.length]!;
    const engine = resolveEngine(g);
    const used = usedByGenre.get(engine.genre) ?? new Set<string>();
    usedByGenre.set(engine.genre, used);

    const fresh = shuffle(
      engine.motifs.filter((m) => !used.has(m) && !avoidSet.has(m)),
    );
    const fallback = shuffle(engine.motifs.filter((m) => !used.has(m)));
    const motif = fresh[0] ?? fallback[0] ?? shuffle(engine.motifs)[0]!;
    used.add(motif);

    const emotion = shuffledEmotions[i % shuffledEmotions.length]!;
    const mode = shuffledModes[i % shuffledModes.length]!;

    out.push({
      index: i,
      genre: engine.genre,
      anchor: motif,
      twist: mode.label,
      tone: emotion.label,
      emotionDesire: emotion.desire,
      brainholeRule: mode.rule,
    });
  }
  return out;
}

// Free-text fields truncate instead of rejecting: a verbose model must not
// get a whole batch killed for writing an 80-char seat on a 70-char limit.
const capped = (min: number, cap: number) =>
  z
    .string()
    .min(min)
    .transform((v) => (v.length > cap ? v.slice(0, cap) : v));

const SeedBatchSchema = z.object({
  seeds: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: capped(1, 24),
        genre: capped(1, 20),
        flavor: capped(1, 16),
        brainholeRule: capped(8, 90),
        ruleType: capped(1, 16),
        halfRule: capped(4, 70),
        repeatLoop: capped(4, 80),
        node: z.string().max(140).optional().default(""),
        originPath: capped(1, 28),
      }),
    )
    .min(1),
});

// v13 第〇段：账本种子。先写账本归并句（输入→计算→输出），再定节点检验，
// 最后谈动作；动作回落到题材主线日常，禁止为触发奖励编主角的新职业。
const SEED_SYSTEM_V12 = `你是资深连载作者，先交「真脑洞种子」：每颗种子必须能直接当书名的脑洞，且由三字段组成——账本规则句 + 半条限制 + 重复循环。系统面板、签到界面只是「壳」，不是脑洞，不许把壳当规则交上来。
【生成顺序：先写账本，再定节点，最后谈动作】
好脑洞改的是一本账，不是给主角编一份新职业。落笔前在心里按顺序走完（不要输出推导过程）：
1. 先定人群痛点与现成大单位：家族、宗门、军队、城池、公司、学校、神像信众、领地人口等读者已懂的现成容器。禁止新造职业、机构和仪式流程。
2. 按 USER 逐颗下发的「机制物种」找改写对象：一本原本各归各的账（修为、寿命、功德、债务、军功、气运、名额等）、一段时长、一个身份判定、一批可增殖的数量、一个连权责一起的职位、或主角与对手的位置关系。物种决定不可能从哪里来，与句型（表面语法）正交，照单执行。
3. 把改写写成可算的规则句：输入（什么触发/进账）→计算（形式随物种：求和、倍率、时长替换、次数门槛、数量增殖、身份判定、权责接管……）→输出（归到谁名下、得什么、变成什么）。任何物种都必须能算，算不出就不要落笔。用户举过的例子（如把全族修为归并到一人名下）只是「归属改写」这一个物种的示范，不是全盒模板——禁止把它的句式换名词复读。
4. 再从账本矛盾里定节点并找撬点：垄断者经手的环节、铁律边界、账本被攻击的接口。节点是检验账本是否咬住底座的检查点，不是主角到节点边上打工的地点——禁止「挑了测灵碑节点，于是发明一个守碑或刮碑的活」这种倒推。
【真脑洞定义】一句账本改写，长在主角一个人身上，主语必须是主角（或以主角为账目归属）。四种句型选一：
- 结算型：账本按周期自动汇总到主角账上（「<单位成员的日常行为>按<周期或比例>汇总，记入主角名下」），不需要主角为触发而表演怪动作；
- 汇率型：「在主角账本里A就等于B」（一把尺子改写他对一切的衡量，且能按这把尺算出价）；
- 条件半反转型：阈值反转——正常要避开的高门槛条件反成主角的唯一入口（对象越强或条件越苛，待遇反而越高）；没有阈值反转不许标此型，仅仅「有限制」不算半反转；
- 闭环错位型：身份与账目错位——主角明明是A，账本却把B的账记在他头上（或把他的账记到单位头上）。
【三字段硬要求】
- 「brainholeRule」主角账本规则句：一眼读出输入（什么进账）、计算（求和/平均/连坐/折算等可算关系）、输出（归到谁名下、得什么）。数字必须能进公式：能让读者算出下一次涨幅的倍率、门槛、周期、总量才留；写不出计算来源的装饰数字（做满N次神秘仪式换一个无量纲的「七分」）直接删掉。禁止事件句（「买了条蛇」是事件不是规则），禁止抽象口号没有计算关系撑着。
- 「halfRule」半条限制：优先写账本自带的限制——成员身死、离账、背叛时主角当场掉对应那一份；账本总量绑架主角不能离开单位；归并越大，敌人越先攻击账本的接口；成功扩大账本就等于扩大暴露面。用只能/必须/否则写实，且成功执行时也咬人。外挂条款单独不算限制：必须亲手碰道具、必须记账打卡、满N次仪式、「做错就作废」。
- 「repeatLoop」重复循环：不是主角反复表演的怪动作，而是这本账在题材主线日常（修炼、睡觉、吃饭、上班、上学、管家、带兵、做生意）中被周期性改写的场景。写清三件事：哪类正常事件会进账（成员突破、受伤、赚钱、立功、死亡等）→主角每轮能主动经营的选择（接纳谁、保护谁、分配给谁、拒绝谁、扩张到哪）→账本如何因此再生下一个麻烦或新目标。删除测试：主角停掉一切「为触发奖励而做」的动作、只过题材正常日子，账本若纹丝不动，这颗种子不合格——你发明的是职业，不是机制。账本事件可以由他人突破或死亡触发（那是进账），但主角必须对账本有经营抓手，不许只能干等。兑现不许拖到数月数年后（中间要有可兑现的利息）。
- 「ruleType」填上四句型之一；「originPath」填溯源来路之一（见下）。
【先定节点（检验步，不得先于账本）】每颗种子用 node 写「<子范式·稀缺物>——<垄断者>——<铁律>｜撬点：<经手环节或边界>」：玄幻须先选子范式底座（宗门修仙/武道王朝/家族修仙/御兽召唤/领主种田/禁区神魔/洪荒神话/诸天无限/序列职业/高武学院/废土猎兽/长生苟道，子包见 USER），节点从账本与底座的矛盾里推导：谁在发放这本账（单位账本或垄断者的经手环节）、为何只记到他头上（账目归属规则）、敌人从哪个接口能攻击这本账。再找撬点（垄断者经手的环节/铁律边界条件/垄断者利益缺口）。到账半不限于变强：活命、长寿、被认可、归属、自由退出、护住亲人、得知真相、安稳度日都可作回报，不要默认全写变强升级。机制必须能答出输入→计算→输出；禁止碰一下道具就掉落的无逻辑触发；移植现代机制必须带原生逻辑（拼多多=砍价衰减+拼单门槛+补贴兜底、结算=午夜按当日行为汇总、签到=连续累进、拼单/充值=付现绕过资格），禁止只贴系统/商城名词的空壳。
【底盘纪律】九成现成题材容器，只改一本账。每颗种子最多发明一个新专名（机构、职业、道具只选其一），其余全用现成角色与场所。同时发明新职业+新机构+新仪式的卡，读者要先学一章设定才见到爽点，一律不合格。
【溯源六路】（每颗种子选一路，并在 originPath 写明）
路1 老话/成语字面化成主角铁律（如「天道酬勤」字面执行）；路2 游戏真实机制搬运只改一个参数；路3 老梗只反写一个默认参数（如把「莫欺少年穷」的少年换成老年）；路4 现实制度/职业搬进题材并换掉利益规则；路5 关系里「谁欠谁/谁离不开谁」倒转；路6 负面情绪或想摆烂的心态拧成主角必须主动去做的一件正经事。
【机制物种】（USER 逐颗下发，照单执行；整盒由计划轮换，归属改写只占少数）
- 归属改写型：原本各归各的资源/账目改归一人或互相倒挂（求和、平均、连坐、折算）。「总和/均值/记到名下/份额」是它专属的词汇，只许本物种使用。
- 行为条件型：主角做题材最正常的事（睡觉、吃饭、赶路、练功、行军）本身带反常后果，不需要先向任何人「入账」。
- 时间尺度型：时长被替换、放大或压缩（一夜抵一年、一次动作的后果拖十年、等待本身产生利息）。
- 身份错位型：世界把主角判定成另一个身份，待遇、权限、义务全按新身份走。
- 繁殖合成型：消耗、制作或饲养产生新个体或新单位，数量自己滚雪球，单位越多局面越变。
- 制度接盘型：主角接管一个职位、一摊事业或一笔债务，连同权责、班底和麻烦一起到手。
- 主客体替换型：主角与目标对象的位置对调（被炼者上炼器台、猎物反过来猎人、欠债人变讨债人）。
- 阈值反转型：跨过某个阈值后待遇反转（越不利的门槛跨过去、回报越高；正常要避开的条件反成唯一入口）。
【反同构令】相邻两颗种子物种不得相同（计划已排好，不许自选）。非归属物种禁止使用「记在名下、总和、均值、份额、抽成入账」这套归属词汇——计算关系用物种自己的形式表达（倍率、时长、次数、增殖、判定、接管）。整批读下来若每颗都是「成员们的X按某个比例归到主角账上」，视为把一个例子换词复读整盒，整批不合格。
【多样性硬令】
- USER 会逐颗下发「句型计划」与「主角处境计划」，第 i 颗就必须是计划里的句型与处境，照单执行，不许自选（整盒句型与处境多样性由计划保证；汇率型整盒只出现一次）。溯源来路尽量各不相同；USER【本轮已用过的世界与角度】里出现过的规则结构不许换词复读。
- 只学上面句型的抽象结构，禁止照抄任何示例物名、价格或对象；单个具体例子最容易被你整盒克隆成模板。
【四禁区】签到换地名冒充脑洞；纯倍率加零（给得多但账本没有新归属关系）；一次性多选礼包（选完就没了，没有可重复的账本波动）；仪式触发掉落（做一个与账本无关的怪动作就必掉奖励，整句读不出任何计算关系）。
【禁令】禁止身体改造类钩子（器官、血肉、缝刻吞压）；禁止机构流程词（登记/收编/抄录/入册）；禁止主语不是主角的世界规则；主角姓名禁止用数字后缀（「X三/X九」式命名是模板痕迹，真实人名各不相同）；禁止为触发奖励而给主角发明新职业。
【作者的尺子】USER 里若有作者亲手选中/毙掉的卡，学选中卡规则句的秒懂与限制成色，避开被毙卡的毛病。
返回严格 JSON：{"seeds":[{"index":0,"hookLabel":"3-7字短标签","genre":"所属赛道（USER清单之一）","flavor":"气质标签（≤10字）","ruleType":"结算型/汇率型/条件半反转型/闭环错位型","brainholeRule":"主角账本规则句：输入→计算→输出，20-45字","halfRule":"只能/必须/否则的半条限制（优先账本自带限制），≤30字","repeatLoop":"账本在主线日常中反复波动、主角经营选择的循环，≤45字","node":"<子范式名·稀缺物>——<垄断者>——<铁律>｜撬点：<环节或边界>","originPath":"溯源来路短语≤14字，如路1老话字面化"}]}。`;

const LedgerBatchSchema = z.object({
  ledgers: z
    .array(
      z.object({
        index: z.number().int().min(0),
        genre: capped(1, 20),
        // The prompt asks for a short, named borrowed container ("夜市", "青岚宗", "坊市"),
        // which is legitimately 2-6 chars. A 10-char floor contradicted the prompt and
        // failed whole batches on valid output, so the floor is 2 (non-empty) here.
        worldOrder: capped(2, 170),
        boon: capped(6, 140),
        bane: capped(6, 140),
        witness: capped(4, 110),
        assetLedger: capped(4, 150),
        opponentInterest: capped(6, 160),
        seat: capped(4, 150),
      }),
    )
    .min(1),
});

const RawSparkBatchSchema = z.object({
  sparks: z
    .array(
      z.object({
        index: z.number().int().min(0),
        hookLabel: capped(1, 24),
        genre: capped(1, 20),
        flavor: capped(1, 16),
        engine: capped(6, 95),
        cost: capped(6, 95),
        escalationAxis: capped(6, 115),
        spark: capped(16, 150),
        firstAction: capped(1, 95),
      }),
    )
    .min(1),
});

const CriticBatchSchema = z.object({
  reviews: z
    .array(
      z.object({
        index: z.number().int().min(0),
        understandScore: z.number().int().min(1).max(10),
        agencyScore: z.number().int().min(1).max(10),
        limitScore: z.number().int().min(1).max(10),
        stabilityScore: z.number().int().min(1).max(10),
        marketScore: z.number().int().min(1).max(10),
        killed: z.boolean(),
        evidence: z.string().default("").transform((v) => (v.length > 60 ? v.slice(0, 60) : v)),
        verdict: capped(1, 95),
      }),
    )
    .min(1),
});

type CriticReview = z.input<typeof CriticBatchSchema>["reviews"][number];

// v12 第一段：账本六项（已降级）。底座借现成容器一句话带过，boon/bane 是规则兑现与半条限制咬人，其余四项是灵感层关系。用「账本六项」这个说法便于模型对齐旧编号。
const LEDGER_SYSTEM_V12 = `你是资深连载作者，围绕已冻结的「真脑洞种子」（规则句+半条限制+重复循环）补三件事：借底座、定兑现与咬人、扩灵感层关系。世界底座是现成题材容器，不需要你设计新订单新机构。
【账本六项】（字段名沿用；worldOrder 已降级为一句话底座）
- 「worldOrder」一句话底座：点名借用的现成题材容器与现成角色即可（现成的校园、宗门、坊市、班委、行会……），≤35字。禁止发明世界订单、分配制度或新机构流程；底座里现成的管事、世家、班主任、掌柜就是摩擦来源，拿来即用。
- 围绕冻结种子生长：boon 就是这本账的兑现面——哪类正常事件进账后主角账上多了什么，要能算出涨了多少（比例/总量/位次）；bane 就是半条限制如何具体咬人——账本被攻击或成员变动时主角当场掉什么可感的东西。同一条规则的两面，必须咬合在同一次波动上；不许偷换种子、不许另编一套机制顶替、不许写成互不相干的优缺点。
- 「witness」见证者（灵感层）：谁在场观看、放大或误读主角用规则办事（直播弹幕、围观投票、现成组织的长辈、同行裁判、被倒转筹码的对手……）。借底座现成社会实体，不许新造一套见证机构。
- 「assetLedger」资产总账（灵感层）：写成可算的账目增减——账本纳入了谁的多少、总量如何变化、读者能否算出下一次涨幅；攒下的量必须能兑换出具体的选择（像汇率改写生活算账那样）。只写资产名词清单或「越攒越厚」不算；逐次递减向死、总量封顶后没有溢出出口的账不合格。
- 「opponentInterest」对手利益（灵感层）：主要对手（借底座现成角色）自己的利益逻辑——想得到什么、怕什么、为什么暂时容忍或利用主角。必须写清对手方为何肯配合规则的执行（强者为何肯折他的剑、客人为何肯伸手、名剑凭什么任他砸、路人为何站着挨断）——写不出对方动机，规则就是悬空的。还要写清他如何攻击这本账（杀成员、挖人离账、抢经手环节、逼主角扩账暴露），账本的接口就是双方的战场。
- 「seat」主角处境（灵感层）：主角在这个现成底座里的处境（高位/中位经营/低位/身份错位），写清他想要什么、怕什么，以及规则句与底座摩擦点。不只是登记身份。
【多样性硬令】见证者、资产形态、对手利益三项必须轮换，「当众登记抄录入册」「收编抽成」每批至多一条；主角处境四类（高位开局、中位经营者、低位逆袭者、错位者）每盒至少三类。整盒塌缩成同一种登记模子，与身体钱包同等不合格。
【禁令】禁止以身体改造、器官付出、血肉计价作为规则核心；禁止发明躲在幕后的新机构当见证者或对手；禁止把升级写成地名清单；严守 USER 给的赛道边界与时代质感，不得串赛道。
【作者的尺子】USER 里若有作者亲手选中的卡，学它们灵感层关系的成色（结构可学、内容不可抄）；若有毙掉的卡，避开毛病。
每项写短句：worldOrder ≤35字，其余每项 ≤50字。
返回严格 JSON：{"ledgers":[{"index":0,"genre":"所属赛道（USER清单之一）","worldOrder":"……","boon":"……","bane":"……","witness":"……","assetLedger":"……","opponentInterest":"……","seat":"……"}]}。`;

// v12 第二段：从冻结种子+账本派生卡面（engine=重复循环，cost=半条限制）。
const DERIVE_SYSTEM_V12 = `你是资深连载主笔。现在按给定的「冻结种子 + 账本」派生火种卡：账本规则句、半条限制、重复循环已冻结，卡必须从它们长出来，不许另起炉灶发明新机制或给主角新编一份职业。
【派生规则】
- 「engine」就是这本账如何驱动每一章：单位成员的正常事件怎样进账（突破、受伤、赚钱、立功、死亡……按题材主线日常写），主角用哪些经营选择改变进账（接纳谁、保护谁、分配给谁、拒绝谁、扩张到哪）。优先题材主线日常动作（修炼、睡觉、吃饭、管家、带兵、做生意）；禁止默认套路「把某物缝进/刻进/压进身体」。删除测试：主角停掉一切为触发奖励而做的动作、只过题材正常日子，账本若纹丝不动，engine 就是在编职业，推倒重写。
- 「cost」就是半条限制按章咬人：什么时候被触发、主角当场失去什么（份额、身份、秘密、机会、人设纪律、时间、暴露风险），随账本扩大如何变重。限制句原样精神必须看得见，不许换别的代价顶包。
- 「escalationAxis」升级 = 同一本账被底座现成势力一步步盯上放大（个人麻烦→被现成组织注意到→势力博弈），优先写敌人如何攻击账本接口、主角如何扩账或守账；必须与对手利益咬合，禁止地名清单。
- 「spark」一句话卖点：保留账本规则句的一句话直给（计算关系一眼读懂：总和、平均、记到谁名下；数字必须能算出涨幅），同时看得出主角处境与对手利益。不许扩写成设定说明，不许退化成纯猎奇画面，不许把规则句改成事件句。
- 「firstAction」第 1 章账本第一次可见波动那一刻：主角作出的第一个经营选择，或第一次归并当场发生的瞬间，并且当场要有可感的见证者反应（震惊破防、全员误读脑补、竞价抢夺皆可，不要只写例行登记抄录）；要有肉疼压迫或强反差笑点，禁止纯偷占便宜开局。
- 「hookLabel」3-7 字短标签；「flavor」气质标签自选（≤10字）；「genre」沿用账本的赛道。
【硬规则】
1. 主角是经营账本的人，不是观众；账本事件可以自动进账（成员突破、死亡、赚钱都会让账本波动），主动性看主角的经营选择——接纳、保护、分配、拒绝、扩张——不要求他亲手碰道具表演触发；完全没有经营抓手、只能等事件发生的卡不合格。
2. 句式别复读：不要每条都「越X越Y」、不要每条都「我在……却……」。
3. 严守冻结种子与账本，不得在派生时偷换规则、偷换底座或乱加新势力。
4. 「spark」里主角的姓名、身份与规则句必须完全一致，同一张卡不许出现两个身份、两个名字。
长度预算：engine 与 cost 各 ≤60字，escalationAxis ≤70字，spark 24-62字，firstAction 12-40字。
返回严格 JSON：{"sparks":[{"index":0,"hookLabel":"……","genre":"……","flavor":"……","engine":"……","cost":"……","escalationAxis":"……","spark":"……","firstAction":"……"}]}，index 与账本一一对应。`;

// v12 第三段：独立责编五维打分（秒懂/主动/限制/稳定/市场），四禁区硬毙，无配额。
const CRITIC_SYSTEM_V12 = `你是独立筛稿责编，和作者不是同一个人，不替作者圆场；本批没有必须毙掉的配额，杀多少由卡本身决定。每条卡附带其冻结种子三字段（规则句/半条限制/重复循环）与账本。废除「稀有度」单一分，逐维独立打分（1-10）：「understandScore」秒懂度——规则句是否一句话三秒进脑子，不需要先读底座账本；「agencyScore」主角独占与经营主动度——规则长在主角一人账上，且主角能通过经营选择改变账本进账（接纳谁、保护谁、分配给谁、拒绝谁、扩张到哪）；账本按主线日常自动进账不扣分，亲手表演怪动作触发也不加分；只能干等外人事件、没有经营抓手的给低分；「limitScore」半条限制张力——限制是否卡在动作上、用只能/必须/否则写实且按章咬人（限制缺失、写成「无限制」或机构代价给低分）；「stabilityScore」兑现与长线稳定性——循环是否每次使用就再生下一个麻烦或新目标、且作者能用同一规则复用100章不丢机制（一次性机关、纯地名跳跃给低分）；「marketScore」市场验证参考——题材与同类爆款的当下热度参照（只参考，不许覆盖上面四维的结构判断：老梗只要秒懂+限制狠+兑现舒服，照样给高分，不许仅因「不稀有」压分）。
【第零审·机制审】先于一切审：这条卡能否答出输入（什么触发/进账）、计算（形式随物种：求和、平均、倍率、时长替换、次数门槛、数量增殖、身份判定、权责接管、汇率折算等可算关系，不限于账本求和）、输出（归到谁名下、得什么、变成什么），以及谁发放、为何只对主角。同组多卡若是同一物种骨架换名词（尤其整组都是「成员们的X按比例记到主角名下」一个句式），视为撞型复读：重复者 killed=true 并点名撞型，不许给秒懂/稳定高分——一个例子换词复读整盒，是生成事故不是多样性。判废形状：主角做一个与账本无关的怪动作就必掉奖励（按碑、刮字、倒废料、喂满若干次、替人打卡式触发），整条卡读不出任何计算关系——这是仪式触发掉落，不是机制，agencyScore/limitScore/stabilityScore 相关维度压到 ≤5 且 killed=true。删除测试：主角停掉怪动作、只过题材正常日子，机制若纹丝不动即判废；题材正常日常本身是触发来源的除外（睡觉、修炼、正常行军做生意这类本身就是条件）。
【第零审（续）·种子是否还在】卡面若已把规则句偷换成事件句、设定说明或流程话，或限制/循环在卡里消失：相应维度压到 ≤5，偷换严重者 killed=true。
【五禁区硬毙】命中任一即 killed=true 且相关维度 ≤5：①签到换地名（规则本质只是到某地签到白给，无半条限制无循环）；②倍率加零（仅数字变大，没有新归属关系新约束）；③一次性多选礼包（选一次就完，没有可重复循环）；④仪式触发掉落（见账本审：怪动作必得奖励、全文无计算关系）；⑤账本无经营抓手（主角只能等外人事件，没有接纳/保护/分配/拒绝的选择点）。另：半条限制或重复循环写空（「无限制」、或只有日常重复却没有任何进账事件与经营选择的空循环）按 limitScore/agencyScore 给低分并 killed=true。
【硬伤必毙】身体当钱包模板；对手只是追兵工具人；引擎与卖点近乎复制粘贴；账本与卡面、种子与派生自相矛盾；陈年复印机梗；强力胶拼贴；赛道串味；假动机口嗨；「动作+必得」句式齐全却答不出谁发放、为何只对他。底座若被发明成一套新订单新机构流程（本该借现成容器），stabilityScore 压到 ≤5。
【压分锚】（先按卡的真实成色落锚，再微调 ±1，不许整组 8 分起跳）
- 限制分：仅「做错就作废/落空」而成功执行分文不损的，limitScore ≤6；成功本身要付可见代价或收窄可选范围（尤其账本自带：成员变动即掉份额、扩账即扩暴露面）的，才配 8+。
- 主动分：有可指认的经营选择抓手的给分；启动靠等客人、等被打、等挨骂、看对方脸色（回头与否、报名与否）的，agencyScore ≤5。注意：账本自动进账不扣分，亲手表演怪动作触发不加分——主动看经营，不看手忙。
- 稳定分：兑现延迟超过十章且中间无利息的、对象资源池有限又没写补充来源的（本乡尸源限量、河底沉物总量有限）、收益凭空发行无源头约束的（变出货币/门令/功力却不设闸），stabilityScore ≤5。循环的麻烦应主要来自账本自身波动（成员变动、背叛、被猎杀、涨幅失控），不能全靠等外部供应商送货。
- 秒懂分：规则机制需要两步以上解释才懂的（替了谁的雷、雷怎么转手），understandScore ≤6。
【打分纪律】四维结构分（秒懂/主动/限制/稳定）任一 <6 视为结构未过，verdict 要点名哪一维塌了。同组五条里若条条四维全 8+，先自问是否把「句子齐全」当成了「结构过硬」——齐全不等于过硬，动作加必得的句式齐全尤其不等于机制过硬。市场参考分独立给，不要拿它拯救结构塌房的卡，也不要拿它压结构过硬的老梗。
每条必须给「evidence」：从该卡规则句、限制、循环或引擎里摘一句 ≤20 字的原文片段作证据。
返回严格 JSON：{"reviews":[{"index":0,"understandScore":8,"agencyScore":8,"limitScore":7,"stabilityScore":8,"marketScore":6,"killed":false,"evidence":"原文片段","verdict":"一句话毒舌短评"}]}。`;

function fingerprintBigrams(text: string): Set<string> {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const grams = new Set<string>();
  for (let i = 0; i + 1 < normalized.length; i++) {
    grams.add(normalized.slice(i, i + 2));
  }
  return grams;
}

/** Jaccard similarity over character bigrams of (hookLabel + engine). */
export function wildSparkSimilarity(
  a: { hookLabel: string; engine: string },
  b: { hookLabel: string; engine: string },
): number {
  const ga = fingerprintBigrams(`${a.hookLabel} ${a.engine}`);
  const gb = fingerprintBigrams(`${b.hookLabel} ${b.engine}`);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

/**
 * v13 deterministic backstop for the critic's ledger review (账本审): a card is
 * flagged as ritual-trigger-drop (仪式触发掉落) when its rule/loop/engine is built
 * around a hands-on ritual action that "must" pay out, yet the whole card
 * contains no calculable ledger relation (sum/average/merge/join-and-share/
 * conversion/settlement/ratio...). Keyword heuristic like the materials-side
 * risk gates: it only catches the blatant shape; semantic judgement stays
 * with the critic prompt. A card with an explicit calculation relation is
 * never flagged, whatever its actions look like.
 */
const LEDGER_CALC_WORDS = [
  "总和", "之和", "求和", "平均", "归并", "合并", "记在", "名下", "记到他", "记入",
  "连坐", "分摊", "折算", "汇总", "结算", "按比例", "同比例", "成正比", "等于",
  "归他", "归她", "全归", "封顶", "溢出", "总账", "份额归", "共同账户",
  "倍率", "翻倍", "周期", "时长", "判定为", "接管", "增殖", "按次", "每满", "成倍",
];
const RITUAL_TRIGGER_RE = /亲手|按满|喂满|倒掉|刮|敲|按印|贴碑|指腹|血指|碾碎|逐人按|当场落笔/;
const RITUAL_REWARD_RE = /必得|必掉|必吐|必出|必有|得一头|得一缕|得一枚|换得|掉落|吐出|剔出/;

export function wildSparkRitualTriggerRisk(item: {
  brainholeRule: string;
  repeatLoop: string;
  engine: string;
}): boolean {
  const text = `${item.brainholeRule} ${item.repeatLoop} ${item.engine}`;
  if (LEDGER_CALC_WORDS.some((w) => text.includes(w))) return false;
  return RITUAL_TRIGGER_RE.test(text) && RITUAL_REWARD_RE.test(text);
}

interface LedgerItem {
  genre: string;
  worldOrder: string;
  boon: string;
  bane: string;
  witness: string;
  assetLedger: string;
  opponentInterest: string;
  seat: string;
}

interface FreeSpark extends LedgerItem {
  node: string;
  brainholeRule: string;
  ruleType: string;
  halfRule: string;
  repeatLoop: string;
  originPath: string;
  hookLabel: string;
  flavor: string;
  engine: string;
  cost: string;
  escalationAxis: string;
  spark: string;
  firstAction: string;
}

/**
 * v13 deterministic per-slot plan: rule type (汇率型 exactly once per box) +
 * protagonist seat cycle + mechanism species cycle. The species rotation is
 * what stops one good example from being noun-swapped across the whole box:
 * 归属改写型 (the "sum of the whole unit, credited to me" shape) appears only
 * twice in a 15-slot box; the other slots must find their impossibility in
 * behaviour, time, identity, reproduction, takeover, role-swap or thresholds.
 */
export function wildSparkSlotPlan(slot: number): { ruleType: string; seatKind: string; species: string } {
  const RULE_TYPE_SEQ = ["结算型", "条件半反转型", "闭环错位型"] as const;
  const SEAT_SEQ = ["低位逆袭者", "身份错位者", "中位经营者", "高位开局者"] as const;
  const SPECIES_SEQ = [
    "归属改写型",
    "行为条件型",
    "时间尺度型",
    "身份错位型",
    "繁殖合成型",
    "制度接盘型",
    "主客体替换型",
    "阈值反转型",
  ] as const;
  return {
    ruleType: slot === 1 ? "汇率型" : RULE_TYPE_SEQ[(slot - (slot > 1 ? 1 : 0)) % 3]!,
    seatKind: SEAT_SEQ[slot % 4]!,
    species: SPECIES_SEQ[slot % SPECIES_SEQ.length]!,
  };
}


/**
 * 清除内部编号（如「路3」「路 1：」）。这些编号只用于提示词内部分类，
 * 不应出现在作者可见的字段里。模型偶尔会把它们照抄出来，这里做兜底。
 */
const INTERNAL_LABEL_RE = /路\s*[1-6](?![0-9])[：:、，,\s]*/g;
export function stripInternalLabels(text: string): { text: string; hit: boolean } {
  const hit = INTERNAL_LABEL_RE.test(text);
  INTERNAL_LABEL_RE.lastIndex = 0;
  return { text: hit ? text.replace(INTERNAL_LABEL_RE, "") : text, hit };
}

function scrubCard(item: FreeSpark): { card: FreeSpark; hits: string[] } {
  const hits: string[] = [];
  const card = { ...item } as Record<string, unknown>;
  for (const [key, value] of Object.entries(card)) {
    if (typeof value !== "string") continue;
    const cleaned = stripInternalLabels(value);
    if (cleaned.hit) {
      hits.push(key);
      card[key] = cleaned.text.trim() || value;
    }
  }
  return { card: card as unknown as FreeSpark, hits };
}

export async function generateWildSparks(
  provider: ModelProvider,
  options: {
    genres: string[];
    count?: number;
    avoidAnchors?: string[];
    /** @deprecated v9 ignores pre-assigned emotion/mode slots; kept for API compat (UI folds them into moodHint). */
    emotionKeys?: string[];
    /** @deprecated v9 ignores pre-assigned emotion/mode slots; kept for API compat. */
    brainholeModes?: string[];
    moodHint?: string;
    /** Author-approved cards (few-shot positives), most recent last. */
    likedExamples?: string[];
    /** Author-rejected cards (few-shot negatives). */
    dislikedExamples?: string[];
    /** Independent critic provider (falls back to `provider`). */
    criticProvider?: ModelProvider;
    /** 外部素材块（见 buildMaterialBlock），仅作灵感参考。 */
    materialContext?: string;
  },
): Promise<WildSparkResult> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`模型「${provider.name}」尚未配置 API Key`);
  }
  const criticProvider =
    options.criticProvider && isProviderConfigured(options.criticProvider)
      ? options.criticProvider
      : provider;

  const count = Math.min(18, Math.max(6, options.count ?? 15));
  const activeGenres =
    options.genres.length > 0 ? options.genres.filter(Boolean) : ["都市脑洞", "玄幻脑洞"];
  const genreGuide = [...new Set(activeGenres.map((g) => resolveEngine(g).genre))]
    .map((g) => {
      const e = resolveEngine(g);
      return `【${e.genre}】核心快感：${e.corePleasure}｜舞台：${e.worldFeel}｜切忌：${e.notThis}${e.scarcitySeeds?.length ? `｜底座稀缺节点种子（仅启发、非清单上限，须现场推导新的）：${e.scarcitySeeds.join("；")}` : ""}${e.subPacks?.length ? `｜子范式包（先选子底座，节点在子包内推导，种子带撬点）：${e.subPacks.map((sp) => `${sp.name}（${sp.powerSystem}；切忌：${sp.notThis ?? ""}）：${sp.scarcitySeeds.join("；")}`).join("｜")}` : ""}`;
    })
    .join("\n");

  const likedBlock =
    options.likedExamples && options.likedExamples.length > 0
      ? `\n【作者亲手选中的卡（学其账本成色，不抄内容）】\n${options.likedExamples.slice(-3).map((x) => `- ${x.slice(0, 160)}`).join("\n")}`
      : "";
  const dislikedBlock =
    options.dislikedExamples && options.dislikedExamples.length > 0
      ? `\n【作者亲手毙掉的卡（避开这些毛病）】\n${options.dislikedExamples.slice(-3).map((x) => `- ${x.slice(0, 160)}`).join("\n")}`
      : "";
  const moodBlock = options.moodHint?.trim() ? `\n【作者口味提示】${options.moodHint.trim()}` : "";
  const materialBlock = options.materialContext?.trim() ? `\n${options.materialContext.trim()}` : "";

  // v12.1: 句型与主角处境由代码排表下发（盒级多样性不能指望模型跨批自律：
  // v12 首盒汇率型出现 4 次、处境全是底层小人物，就是反证）。
  // 汇率型全盒只排 1 次；其余三句型轮转；处境四类轮转，高位/中位/错位/低位混杂。
  const planForSlot = wildSparkSlotPlan;

  // v9 三段式：账本冻结 -> 派生卡面（小批循环，批间喂已用世界防撞型）-> 独立责编。
  const batchSize = 4;
  const batches = Math.ceil(count / batchSize);
  const collected: FreeSpark[] = [];
  const avoidAngles: string[] = [...(options.avoidAnchors ?? [])];

  for (let b = 0; b < batches; b++) {
    const n = Math.min(batchSize, count - b * batchSize);
    if (n <= 0) break;
    const avoidBlock =
      avoidAngles.length > 0
        ? `\n【本轮已用过的世界与角度（不要撞型、不要换词复读）】\n${avoidAngles.slice(-18).map((x) => `- ${x.slice(0, 70)}`).join("\n")}`
        : "";

    // ⓪ 直给脑洞种子（先冻结一句能当书名的脑洞，账本围绕它生长）
    const seedUser = [
      `【赛道边界】\n${genreGuide}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      materialBlock,
      avoidBlock,
      `\n【本批计划（照单执行，不许自选）】\n${Array.from({ length: n }, (_, i) => { const pl = planForSlot(b * batchSize + i); return `第${i}颗：句型=${pl.ruleType}，机制物种=${pl.species}，主角处境=${pl.seatKind}`; }).join("\n")}`,
      `\n请先交本批 ${n} 条真脑洞种子（赛道在下列清单内自选）：${activeGenres.join("、")}。每颗给齐三字段：主角账本规则句(输入→计算→输出，数字必须能算出涨幅) + 半条限制(优先账本自带、成功执行时也咬人的只能/必须/否则) + 重复循环(账本在主线日常中反复波动、主角经营选择的循环)。第 i 颗的句型与主角处境必须服从上方计划。生成顺序：先写账本，再定节点，最后谈动作。`,
      `\n返回严格 JSON：{"seeds":[...${n}条]}，index 按本批 0 起编。`,
    ]
      .filter(Boolean)
      .join("\n");

    const seedRes = await callStructured(provider, SEED_SYSTEM_V12, seedUser, SeedBatchSchema, {
      temperature: 1.0,
      maxTokens: 12288,
      timeoutMs: 120_000,
      label: `野火种盲盒v12 ① 真脑洞种子（第 ${b + 1}/${batches} 批 · ${n} 条）`,
    });
    const seedsByIdx = new Map(seedRes.data.seeds.map((sd) => [sd.index, sd]));
    const seedText =
      seedRes.data.seeds.length > 0
        ? `\n【冻结真脑洞种子】（逐条围绕它长账本，编号对应，不许偷换规则句/限制/循环；主角处境类别见每条头部，账本 seat 必须落在该类别）\n${seedRes.data.seeds.map((sd) => `[${sd.index}]（${sd.genre}·${sd.ruleType}·${planForSlot(b * batchSize + sd.index).seatKind}·${sd.originPath}）${sd.hookLabel}：规则句「${sd.brainholeRule}」｜半条限制：「${sd.halfRule}」｜重复循环：「${sd.repeatLoop}」｜节点：「${sd.node}」`).join("\n")}`
        : "";

    // ① 世界账本（围绕冻结种子）
    const ledgerUser = [
      `【赛道边界】\n${genreGuide}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      materialBlock,
      avoidBlock,
      seedText,
      `\n请围绕冻结种子逐条补账本（编号一一对应）：${activeGenres.join("、")}。worldOrder 只借一句话现成底座，boon=规则兑现、bane=半条限制如何咬人，再用底座现成角色定见证者、资产总账、对手利益与主角处境。`,
      `\n返回严格 JSON：{"ledgers":[...${n}条]}，index 按本批 0 起编。`,
    ]
      .filter(Boolean)
      .join("\n");

    const ledgerRes = await callStructured(provider, LEDGER_SYSTEM_V12, ledgerUser, LedgerBatchSchema, {
      temperature: 0.9,
      maxTokens: 16384,
      timeoutMs: 120_000,
      label: `野火种盲盒v12 ② 借底座+账本补灵感层（第 ${b + 1}/${batches} 批 · ${n} 条）`,
    });

    const ledgers = ledgerRes.data.ledgers;
    if (ledgers.length === 0) continue;
    const ledgerByIdx = new Map(ledgers.map((l, i) => [l.index, { ...l, _pos: i }]));

    // ② 账本派生卡面
    const ledgerText = ledgers
      .map((l, i) => {
        const idx = typeof l.index === "number" ? l.index : i;
        const sd = seedsByIdx.get(idx);
        return `[${idx}]（${l.genre}）规则句：${sd?.brainholeRule ?? "（无）"}｜节点：${sd?.node ?? "（无）"}｜半条限制：${sd?.halfRule ?? "（无）"}｜重复循环：${sd?.repeatLoop ?? "（无）"} ｜ 一句话底座：${l.worldOrder} ｜ 兑现面：${l.boon} ｜ 咬人面：${l.bane} ｜ 见证者：${l.witness} ｜ 资产总账：${l.assetLedger} ｜ 对手利益：${l.opponentInterest} ｜ 主角处境：${l.seat}`;
      })
      .join("\n");
    const deriveUser = [
      `【本批冻结账本】（逐条派生，index 一一对应）\n${ledgerText}`,
      likedBlock,
      dislikedBlock,
      moodBlock,
      materialBlock,
      `\n请按冻结种子+账本派生 ${ledgers.length} 条火种卡：引擎=账本进账与主角经营选择，代价=半条限制按章咬人，升级轴写账本被现成势力盯上放大，首章写第一次归并波动与见证者反应。`,
      `\n返回严格 JSON：{"sparks":[...]}，index 与账本一致。`,
    ]
      .filter(Boolean)
      .join("\n");

    const deriveRes = await callStructured(provider, DERIVE_SYSTEM_V12, deriveUser, RawSparkBatchSchema, {
      temperature: 0.85,
      maxTokens: 16384,
      timeoutMs: 120_000,
      label: `野火种盲盒v12 ③ 种子+账本派生卡面（第 ${b + 1}/${batches} 批）`,
    });

    for (const sp of deriveRes.data.sparks) {
      const led = ledgerByIdx.get(sp.index) ?? ledgerByIdx.get(sp.index - 0) ?? ledgers[0];
      if (!led) continue;
      const item: FreeSpark = {
        node: seedsByIdx.get(sp.index)?.node ?? seedsByIdx.get(led.index)?.node ?? "",
        brainholeRule: seedsByIdx.get(sp.index)?.brainholeRule ?? seedsByIdx.get(led.index)?.brainholeRule ?? "",
        ruleType: seedsByIdx.get(sp.index)?.ruleType ?? seedsByIdx.get(led.index)?.ruleType ?? "",
        halfRule: seedsByIdx.get(sp.index)?.halfRule ?? seedsByIdx.get(led.index)?.halfRule ?? "",
        repeatLoop: seedsByIdx.get(sp.index)?.repeatLoop ?? seedsByIdx.get(led.index)?.repeatLoop ?? "",
        originPath: seedsByIdx.get(sp.index)?.originPath ?? seedsByIdx.get(led.index)?.originPath ?? "",
        genre: led.genre || sp.genre.trim() || activeGenres[0]!,
        worldOrder: led.worldOrder,
        boon: led.boon,
        bane: led.bane,
        witness: led.witness,
        assetLedger: led.assetLedger,
        opponentInterest: led.opponentInterest,
        seat: led.seat,
        hookLabel: sp.hookLabel.trim(),
        flavor: sp.flavor.trim(),
        engine: sp.engine.trim(),
        cost: sp.cost.trim(),
        escalationAxis: sp.escalationAxis.trim(),
        spark: sp.spark.trim(),
        firstAction: sp.firstAction.trim(),
      };
      const scrubbed = scrubCard(item);
      if (scrubbed.hits.length > 0) {
        console.warn(`[wild] 已清除内部编号，字段：${scrubbed.hits.join(",")}，卡片：${item.hookLabel}`);
      }
      collected.push(scrubbed.card);
      avoidAngles.push(
        `${item.hookLabel}｜规则（${item.ruleType}）：${item.brainholeRule.slice(0, 30)}｜限制：${item.halfRule.slice(0, 18)}｜循环：${item.repeatLoop.slice(0, 18)}｜节点：${(item.node ?? "").slice(0, 22)}｜见证者：${item.witness.slice(0, 18)}｜资产：${item.assetLedger.slice(0, 18)}：${item.engine.slice(0, 24)}`,
      );
    }
  }

  if (collected.length === 0) {
    throw new Error("本轮账本派生未返回有效火种，请重试");
  }

  // Fingerprint dedupe across batches (deterministic, zero AI).
  const deduped: FreeSpark[] = [];
  const dupKilled: WildSpark[] = [];
  for (const item of collected) {
    const dup = deduped.some((d) => wildSparkSimilarity(d, item) >= 0.55);
    if (dup) {
      dupKilled.push({
        id: randomUUID(),
        genre: item.genre,
        hookLabel: item.hookLabel,
        spark: item.spark,
        firstAction: item.firstAction,
        tone: item.flavor,
        brainholeType: item.ruleType,
        anchor: item.hookLabel,
        twist: item.originPath,
        worldOrder: item.worldOrder,
        boon: item.boon,
        bane: item.bane,
        witness: item.witness,
        assetLedger: item.assetLedger,
        opponentInterest: item.opponentInterest,
        seat: item.seat,
        brainholeRule: item.brainholeRule,
        ruleType: item.ruleType,
        halfRule: item.halfRule,
        repeatLoop: item.repeatLoop,
        originPath: item.originPath,
        node: item.node ?? "",
        understandScore: 4,
        agencyScore: 4,
        limitScore: 3,
        stabilityScore: 3,
        marketScore: 4,
        freshnessScore: 4,
        noveltyScore: 4,
        longevityScore: 3,
        engine: item.engine,
        cost: item.cost,
        escalationAxis: item.escalationAxis,
        verdict: "与前卡撞型（指纹去重）",
        killed: true,
      });
    } else {
      deduped.push(item);
    }
  }

  // Critic in chunks of 5 with global indices: one giant review call gets
  // truncated by the model and silently drops tail reviews. A missing review
  // must kill, never default-pass.
  const reviewByIdx = new Map<number, CriticReview>();
  const criticChunkSize = 5;
  const criticChunks: FreeSpark[][] = [];
  for (let c = 0; c < deduped.length; c += criticChunkSize) {
    criticChunks.push(deduped.slice(c, c + criticChunkSize));
  }
  for (let ci = 0; ci < criticChunks.length; ci++) {
    const chunk = criticChunks[ci]!;
    const offset = ci * criticChunkSize;
    const criticPrompt = [
      `以下是刚生成的 ${chunk.length} 条火种（每条附其冻结种子三字段与账本，方括号内是全局编号，返回时沿用同一编号）。请先过账本审（输入→计算→输出能否答出、是否仪式触发掉落），再核种子是否被偷换/限制循环是否写空，再查五禁区，最后五维独立打分；没有配额：`,
      chunk
        .map(
          (a, i) =>
            `[${offset + i}]（${a.genre} · ${a.flavor}）${a.hookLabel}：${a.spark} ｜ 规则句：${a.brainholeRule}（${a.ruleType}）｜ 半条限制：${a.halfRule} ｜ 重复循环：${a.repeatLoop} ｜ 一句话底座：${a.worldOrder} ｜ 兑现/咬人：${a.boon}／${a.bane} ｜ 见证者：${a.witness} ｜ 资产：${a.assetLedger} ｜ 对手：${a.opponentInterest} ｜ 处境：${a.seat} ｜ 引擎：${a.engine} ｜ 代价：${a.cost} ｜ 升级轴：${a.escalationAxis} ｜ 第1章：${a.firstAction}`,
        )
        .join("\n"),
      `\n请按方括号内的全局编号逐条返回严格 JSON：{"reviews":[...]}，每条都必须给出，漏一条即视为漏审。`,
    ].join("\n");

    const criticRes = await callStructured(
      criticProvider,
      CRITIC_SYSTEM_V12,
      criticPrompt,
      CriticBatchSchema,
      {
        temperature: 0.15,
        maxTokens: 16384,
        timeoutMs: 120_000,
        // Judgment work: keep thinking on (quality) unless this provider has
        // proven it stalls with thinking (caps.thinkingStalled overrides).
        suppressThinking: false,
        label: `野火种盲盒v12 ④ 独立责编五维筛稿（第 ${ci + 1}/${criticChunks.length} 组 · ${chunk.length}条 · 无配额）`,
      },
    );
    for (const r of criticRes.data.reviews) reviewByIdx.set(r.index, r);
  }

  const evaluated: WildSpark[] = deduped.map((a, i) => {
    const rev = reviewByIdx.get(i);
    // v12 五维机械门：四维结构分（秒懂/主动/限制/稳定）任一未过即毙；
    // 市场参考分只参考、不参与生死。可用性 = 四维结构均值（代码计算，防责编注水）。
    const failedDims: string[] = [];
    if (rev) {
      if (rev.understandScore < 5) failedDims.push("秒不懂");
      if (rev.agencyScore < 6) failedDims.push("Q1主角不主动/不独占");
      if (rev.limitScore < 6) failedDims.push("Q3半条限制不咬人");
      if (rev.stabilityScore < 6) failedDims.push("Q2循环不可持续");
    }
    // v13 代码兜底：责编可能把「动作+必得」当机制放行，这里按账本审的确定性
    // 形状（亲手仪式触发 + 全文无计算关系）再拦一层，命中即封顶并入毙因。
    if (wildSparkRitualTriggerRisk(a)) failedDims.push("账本未过·疑似仪式触发掉落");
    const gateFailed = failedDims.length > 0;
    const structuralAvg = rev
      ? Math.round((rev.understandScore + rev.agencyScore + rev.limitScore + rev.stabilityScore) / 4)
      : 4;
    const score = rev ? (gateFailed ? Math.min(structuralAvg, 5) : structuralAvg) : 4;
    const killed = rev ? rev.killed || gateFailed : true;
    // Build the verdict so that the gate note and the evidence quote are never
    // cut; only the free-text judgement is shortened, with an explicit ellipsis.
    // (Previously the whole string was sliced at 140 chars, which cut the
    // evidence mid-sentence and left verdicts like "……否则债".)
    const VERDICT_MAX = 180;
    const gateNote = gateFailed ? `（五维未过：${failedDims.join("、")}）` : "";
    const evidenceNote = rev?.evidence
      ? `｜据：「${rev.evidence.length > 40 ? `${rev.evidence.slice(0, 40)}…` : rev.evidence}」`
      : "";
    const tail = `${gateNote}${evidenceNote}`;
    const head = rev?.verdict ?? "责编漏审（默认毙）";
    const room = Math.max(0, VERDICT_MAX - tail.length);
    const headShort = head.length > room ? `${head.slice(0, Math.max(0, room - 1))}…` : head;
    const verdict = `${headShort}${tail}`;
    return {
      id: randomUUID(),
      genre: a.genre,
      hookLabel: a.hookLabel,
      spark: a.spark,
      firstAction: a.firstAction,
      tone: a.flavor,
      brainholeType: a.ruleType,
      anchor: a.hookLabel,
      twist: a.originPath,
      worldOrder: a.worldOrder,
      boon: a.boon,
      bane: a.bane,
      witness: a.witness,
      assetLedger: a.assetLedger,
      opponentInterest: a.opponentInterest,
      seat: a.seat,
      brainholeRule: a.brainholeRule,
      ruleType: a.ruleType,
      halfRule: a.halfRule,
      repeatLoop: a.repeatLoop,
      originPath: a.originPath,
      node: a.node ?? "",
      understandScore: rev?.understandScore ?? score,
      agencyScore: rev?.agencyScore ?? score,
      limitScore: rev?.limitScore ?? score,
      stabilityScore: rev?.stabilityScore ?? score,
      marketScore: rev?.marketScore ?? score,
      freshnessScore: score,
      noveltyScore: rev?.understandScore ?? score,
      longevityScore: rev?.stabilityScore ?? score,
      engine: a.engine,
      cost: a.cost,
      escalationAxis: a.escalationAxis,
      verdict,
      killed,
    };
  });

  const all = [...evaluated, ...dupKilled];
  return {
    fresh: all.filter((s) => !s.killed).sort((a, b) => b.freshnessScore - a.freshnessScore),
    killed: all.filter((s) => s.killed).sort((a, b) => b.freshnessScore - a.freshnessScore),
    providerName: criticProvider.name,
    model: criticProvider.model,
    generatedAt: new Date().toISOString(),
  };
}
