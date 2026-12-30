/**
 * BP 阶段「我方是 ADC、且我方辅助已经亮出」时的辅助 × 射手搭配规则。
 *
 * 纯本地透明规则：英雄职业 + 技能标签 + 少量广为人知的经典搭档（如娜美+卢锡安、璐璐+金克丝/克格莫、霞+洛、塔里克+卡莉丝塔、布隆+卢锡安）。
 * 不使用实时胜率或隐藏样本，也不预测胜负；只回答「这三名 ADC 与当前辅助的配合度更高」。
 * 分数只用于同一辅助下的候选排序与解释，不是跨英雄强度榜。
 */

// 辅助风格
const STYLE_INFO = {
  enchanter: { label: '保护/增益型软辅', short: '保护软辅' },
  engage: { label: '强开/硬控型硬辅', short: '强开硬辅' },
  hook: { label: '先手钩/强抓型辅助', short: '先手钩辅' },
  warden: { label: '反手保护/防强开型辅助', short: '保护反手辅' },
  mage: { label: '消耗/爆发型法师辅助', short: '法师辅助' },
  roam: { label: '游走/支援型辅助', short: '游走辅助' },
  poke: { label: '远程消耗/先手型辅助', short: '消耗辅助' },
};

// 主要风格 + 次要风格（次要按 SECONDARY_WEIGHT 折算），每条最多两个风格。
const SUPPORT_STYLES = {
  '12': ['engage'],              // 阿利斯塔
  '32': ['engage'],              // 阿木木
  '1': ['mage', 'engage'],       // 安妮
  '22': ['poke', 'engage'],      // 艾希（辅助）
  '432': ['roam', 'mage'],       // 巴德
  '53': ['hook'],                // 布里茨
  '63': ['mage'],                // 布兰德
  '201': ['warden', 'engage'],   // 布隆
  '9': ['mage', 'engage'],       // 费德提克
  '74': ['mage'],                // 黑默丁格
  '910': ['mage'],               // 彗
  '427': ['enchanter', 'warden'],// 艾翁
  '40': ['enchanter'],           // 迦娜
  '43': ['enchanter', 'mage'],   // 卡尔玛
  '89': ['engage'],              // 蕾欧娜
  '117': ['enchanter'],          // 璐璐
  '99': ['mage'],                // 拉克丝
  '57': ['engage'],              // 茂凯
  '800': ['mage', 'enchanter'],  // 梅尔
  '902': ['enchanter'],          // 米利欧
  '25': ['mage', 'warden'],      // 莫甘娜
  '267': ['enchanter'],          // 娜美
  '111': ['engage', 'hook'],     // 诺提勒斯
  '518': ['mage', 'engage'],     // 妮蔻
  '61': ['mage', 'enchanter'],   // 奥莉安娜
  '555': ['hook', 'roam'],       // 派克
  '497': ['engage'],             // 洛
  '526': ['engage'],             // 芮尔
  '888': ['enchanter', 'warden'],// 烈娜塔
  '235': ['poke', 'enchanter'],  // 赛娜
  '147': ['enchanter', 'mage'],  // 萨勒芬妮
  '37': ['enchanter'],           // 娑娜
  '16': ['enchanter'],           // 索拉卡
  '50': ['mage', 'engage'],      // 斯维因
  '223': ['warden'],             // 塔姆
  '163': ['mage'],               // 塔莉垭
  '44': ['enchanter', 'warden'], // 塔里克
  '412': ['hook', 'warden'],     // 锤石
  '161': ['mage'],               // 维克兹
  '101': ['mage'],               // 泽拉斯
  '350': ['enchanter'],          // 悠米
  '26': ['enchanter', 'mage'],   // 基兰
  '143': ['mage'],               // 婕拉
};

// 「poke」风格只给消耗/抓机会型辅助使用（艾希、赛娜），单独给它一个消耗权重组。
const STYLE_RULES = {
  enchanter: { hyper: 2.4, aaspeed: 0.9, poke: 0.5, allin: 0.5, mobile: -0.2 },
  engage: { allin: 2.3, wombo: 1.5, mobile: 0.5, poke: -0.5, hyper: -0.4 },
  hook: { allin: 2.2, wombo: 1.0, mobile: 0.4, poke: 0.3, hyper: -0.4 },
  warden: { hyper: 1.8, allin: 1.2, aaspeed: 0.6, poke: 0.4, wombo: 0.4, mobile: 0.2, safe: 0.2 },
  mage: { poke: 2.0, wombo: 1.0, allin: 0.5, mobile: 0.2, hyper: -0.5 },
  roam: { safe: 1.4, mobile: 0.8, poke: 0.4, allin: 0.2, hyper: -0.5 },
  poke: { poke: 2.2, wombo: 0.8, allin: 0.6, mobile: 0.3, hyper: -0.5 },
};
const SECONDARY_WEIGHT = 0.25;

// ADC 特征标签（覆盖 champions.json 中 33 名带「射手」职业的英雄）
export const ADC_TRAITS = {
  '166': ['mobile', 'allin'],                          // 阿克尚
  '523': ['hyper', 'aaspeed', 'wombo'],                // 厄斐琉斯
  '22': ['hyper', 'aaspeed', 'poke', 'wombo'],         // 艾希
  '268': ['hyper', 'poke', 'wombo', 'mobile'],         // 阿兹尔
  '51': ['hyper', 'aaspeed', 'poke', 'mobile'],        // 凯特琳
  '42': ['poke', 'wombo', 'mobile'],                   // 库奇
  '119': ['allin'],                                    // 德莱文
  '81': ['poke', 'safe', 'mobile'],                    // 伊泽瑞尔
  '104': ['allin', 'mobile'],                          // 格雷福斯
  '126': ['poke', 'allin'],                            // 杰斯
  '202': ['poke', 'wombo'],                            // 烬
  '222': ['hyper', 'aaspeed', 'wombo'],                // 金克丝
  '145': ['hyper', 'aaspeed', 'allin', 'wombo', 'mobile', 'safe'], // 卡莎
  '429': ['allin', 'aaspeed', 'mobile', 'wombo'],      // 卡莉丝塔
  '10': ['hyper', 'aaspeed'],                          // 凯尔
  '203': ['aaspeed', 'mobile'],                        // 千珏
  '96': ['hyper', 'aaspeed'],                          // 克格莫
  '236': ['allin', 'poke', 'mobile'],                  // 卢锡安
  '21': ['allin', 'wombo', 'poke'],                    // 厄运小姐
  '133': ['mobile', 'allin', 'poke'],                  // 奎因
  '360': ['allin', 'wombo', 'mobile'],                 // 莎弥拉
  '235': ['poke', 'safe'],                             // 赛娜
  '15': ['hyper', 'aaspeed', 'safe', 'poke'],          // 希维尔
  '901': ['hyper', 'poke', 'mobile', 'safe'],          // 斯莫德
  '17': ['poke', 'safe'],                              // 提莫
  '18': ['allin', 'aaspeed', 'mobile'],                // 崔丝塔娜
  '4': ['poke', 'allin'],                              // 崔斯特
  '29': ['hyper', 'aaspeed', 'wombo'],                 // 图奇
  '110': ['hyper', 'aaspeed', 'poke', 'wombo'],        // 韦鲁斯
  '67': ['hyper', 'aaspeed', 'mobile', 'safe'],        // 薇恩
  '498': ['hyper', 'aaspeed', 'wombo', 'safe'],        // 霞
  '804': ['hyper', 'aaspeed'],                         // 芸阿娜
  '221': ['hyper', 'aaspeed', 'mobile', 'safe'],       // 泽丽
};

const TRAIT_SHORT = {
  hyper: '站桩持续输出',
  aaspeed: '普攻/攻速节奏',
  allin: '前期对拼爆发',
  poke: '远程消耗',
  wombo: '团战范围爆发',
  mobile: '位移跟进',
  safe: '自保/独立',
};

// 风格 × ADC 特征的简短结论（用于侧浮窗一行）与展开说明（用于主视图理由）。
const SHORT_PHRASE = {
  'enchanter:hyper': (s, a) => `${s}的护盾/增益配${a}的站桩输出`,
  'enchanter:aaspeed': (s, a) => `${s}的增益配${a}的普攻节奏`,
  'enchanter:poke': (s, a) => `${s}的护盾/回复配${a}的手长消耗`,
  'enchanter:allin': (s, a) => `${s}的护盾/治疗配${a}的对拼`,
  'engage:allin': (s, a) => `${s}的强开硬控给${a}创造跟伤害窗口`,
  'engage:wombo': (s, a) => `${s}的群控配${a}的大招爆发`,
  'engage:mobile': (s, a) => `${a}的位移能跟上${s}的开团`,
  'hook:allin': (s, a) => `${s}先手命中后${a}跟上爆发`,
  'hook:wombo': (s, a) => `${s}的先手控配${a}的范围伤害`,
  'warden:hyper': (s, a) => `${s}的反手保护托住${a}站桩`,
  'warden:allin': (s, a) => `${s}的护盾/反手配${a}对拼`,
  'warden:aaspeed': (s, a) => `${s}的保护配${a}持续普攻`,
  'mage:poke': (s, a) => `${s}的消耗配${a}的远程压血`,
  'mage:wombo': (s, a) => `${s}的群控爆发配${a}的大招`,
  'mage:allin': (s, a) => `${s}的控制爆发配${a}集火`,
  'roam:safe': (s, a) => `${a}能自保清线，${s}可放心游走`,
  'roam:mobile': (s, a) => `${a}的位移配${s}的游走节奏`,
  'roam:poke': (s, a) => `${a}远程补线配${s}游走`,
  'poke:poke': (s, a) => `${s}的远程消耗配${a}的压线`,
  'poke:wombo': (s, a) => `${s}的先手控制配${a}的大招`,
  'poke:allin': (s, a) => `${s}的减速/控制配${a}的追击`,
};

const LONG_PHRASE = {
  'enchanter:hyper': (s, a) => `${a}是持续输出型大核，${s}的护盾/回复与增益能把它保护并放大`,
  'enchanter:aaspeed': (s, a) => `${a}吃普攻与攻速节奏，${s}的增益能让输出更顺`,
  'enchanter:poke': (s, a) => `${a}手长能消耗，配${s}的护盾/回复可以稳定压线`,
  'enchanter:allin': (s, a) => `${a}对拼时${s}的护盾/治疗能兜底`,
  'engage:allin': (s, a) => `${s}的强开与硬控能给${a}创造先手跟伤害的击杀窗口`,
  'engage:wombo': (s, a) => `${s}的大范围控制能和${a}的团战爆发/大招连起来`,
  'engage:mobile': (s, a) => `${a}的位移能跟上${s}的开团节奏`,
  'hook:allin': (s, a) => `${s}先手命中后，${a}能马上跟上爆发完成击杀`,
  'hook:wombo': (s, a) => `${s}的先手控制能帮${a}把大招/范围伤害打满`,
  'warden:hyper': (s, a) => `${s}的反手保护/挡技能能让${a}更安心站桩输出`,
  'warden:allin': (s, a) => `${s}的护盾/反手保护适合${a}对拼换血`,
  'warden:aaspeed': (s, a) => `${a}的持续普攻与${s}的保护节奏合拍`,
  'mage:poke': (s, a) => `${s}的远程消耗能帮${a}压血线、抢线权`,
  'mage:wombo': (s, a) => `${s}的爆发与群控能和${a}的大招/团战输出衔接`,
  'mage:allin': (s, a) => `${s}的控制与爆发能配合${a}集火秒人`,
  'roam:safe': (s, a) => `${a}自保/清线能力强，${s}游走时也不容易被越塔`,
  'roam:mobile': (s, a) => `${a}有位移，能配合${s}的游走与先手节奏`,
  'roam:poke': (s, a) => `${a}可以远程补线，配合${s}游走节奏`,
  'poke:poke': (s, a) => `${s}的远程消耗能与${a}一起压血线、抢线权`,
  'poke:wombo': (s, a) => `${s}的先手控制能让${a}的大招/团战伤害更容易打满`,
  'poke:allin': (s, a) => `${s}的减速/控制能让${a}追着打出爆发`,
};

// 少量广为人知的经典搭档：在通用规则之上额外加分，并给出更具体的解释。
const SPECIAL = {
  '117': { // 璐璐
    '222': { bonus: 1.4, short: '经典搭档：璐璐的护盾/增益配金克丝站桩输出', note: '经典「璐璐+金克丝」：护盾、攻速/移速增益与变形保护正好托住金克丝的站桩输出' },
    '96': { bonus: 1.4, short: '经典搭档：璐璐的护盾/增益配克格莫站桩输出', note: '经典「璐璐+克格莫」：璐璐把克格莫的攻速与生存同时拉满，后期站桩最舒服' },
    '29': { bonus: 0.7, note: '图奇隐身进场后吃璐璐护盾/加速，团战持续输出更稳' },
    '51': { bonus: 0.5 }, '22': { bonus: 0.5 }, '523': { bonus: 0.6 }, '67': { bonus: 0.5 }, '145': { bonus: 0.5 }, '221': { bonus: 0.4 },
  },
  '16': { // 索拉卡
    '222': { bonus: 0.8 }, '22': { bonus: 0.6 }, '67': { bonus: 0.6 }, '51': { bonus: 0.5 }, '523': { bonus: 0.6 }, '145': { bonus: 0.4 }, '18': { bonus: 0.4 },
  },
  '40': { // 迦娜
    '222': { bonus: 1.0, note: '经典「迦娜+金克丝」：风女的反手击退/护盾与移速加成，给无位移大核最舒服的站桩环境' },
    '51': { bonus: 0.9, note: '迦娜的手长保护配凯特琳的射程压制，对线很难被强开' },
    '22': { bonus: 0.6 }, '523': { bonus: 0.6 }, '67': { bonus: 0.5 }, '96': { bonus: 0.5 }, '110': { bonus: 0.4 },
  },
  '267': { // 娜美
    '236': { bonus: 3.6, short: '经典搭档：娜美的强化普攻/加速配卢锡安双枪爆发', note: '经典「娜美+卢锡安」：娜美 E 的强化普攻与移速加成，让卢锡安的双枪爆发和拉扯更顺' },
    '51': { bonus: 0.6 }, '22': { bonus: 0.5 }, '222': { bonus: 0.5 }, '145': { bonus: 0.4 }, '21': { bonus: 0.4 },
  },
  '902': { // 米利欧
    '222': { bonus: 1.2, short: '米利欧的护盾/解控配金克丝的安全站桩', note: '米利欧的护盾、解控与射程增益能让金克丝更安全地站桩输出' },
    '51': { bonus: 1.0, note: '米利欧的护盾与移速增益让长手凯特琳更好拉扯点人' },
    '96': { bonus: 0.8 }, '29': { bonus: 0.6 }, '22': { bonus: 0.8 }, '523': { bonus: 0.6 }, '110': { bonus: 0.6 }, '18': { bonus: 0.6 }, '498': { bonus: 0.5 },
  },
  '350': { // 悠米
    '221': { bonus: 1.4, note: '经典「悠米+泽丽」：悠米挂在泽丽身上补移速/护盾/回复，泽丽可以一直拉扯输出' },
    '15': { bonus: 1.0, note: '悠米补足希维尔的续航，希维尔清线发育后团战也很稳' },
    '29': { bonus: 0.8 }, '96': { bonus: 0.8 }, '145': { bonus: 0.8 }, '523': { bonus: 0.8 }, '498': { bonus: 0.5 }, '67': { bonus: 0.6 }, '222': { bonus: 0.6 }, '51': { bonus: 0.5 }, '10': { bonus: 0.4 },
  },
  '43': { // 卡尔玛
    '81': { bonus: 3.6, short: '经典搭档：卡尔玛的护盾/加速配伊泽瑞尔双消耗', note: '经典「卡尔玛+伊泽瑞尔」：双远程消耗加护盾加速，伊泽瑞尔可以一直安全地拉扯输出' },
    '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '51': { bonus: 0.4 }, '236': { bonus: 0.8 }, '21': { bonus: 0.5 },
  },
  '37': { // 娑娜
    '21': { bonus: 1.2, note: '经典「娑娜+厄运小姐」：娑娜的加速与回血让厄运小姐敢上前放弹幕，后期光环也补足团队' },
    '222': { bonus: 0.5 }, '51': { bonus: 0.4 }, '22': { bonus: 0.4 }, '110': { bonus: 0.4 },
  },
  '147': { // 萨勒芬妮
    '21': { bonus: 1.0, note: '萨勒芬妮的护盾/控制与厄运小姐的大范围弹幕，团战很容易连招' },
    '110': { bonus: 0.8 }, '22': { bonus: 0.6 }, '222': { bonus: 0.5 }, '51': { bonus: 0.5 }, '145': { bonus: 0.3 },
  },
  '432': { // 巴德
    '202': { bonus: 1.0, note: '巴德的游走与留人配烬的远程狙击，很容易把残血收掉' },
    '81': { bonus: 0.8 }, '51': { bonus: 0.6 }, '22': { bonus: 0.5 }, '901': { bonus: 0.5 },
  },
  '89': { // 蕾欧娜
    '429': { bonus: 1.0, note: '蕾欧娜的强开硬控能给卡莉丝塔创造连续跟伤害、拔矛的击杀窗口' },
    '360': { bonus: 0.8 }, '145': { bonus: 1.0 }, '236': { bonus: 1.2 }, '119': { bonus: 1.0 }, '18': { bonus: 0.8 }, '21': { bonus: 1.0 }, '22': { bonus: 0.6 }, '51': { bonus: 0.5 }, '67': { bonus: 0.3 },
  },
  '12': { // 阿利斯塔
    '236': { bonus: 1.0 }, '119': { bonus: 0.8 }, '429': { bonus: 1.0, note: '阿利斯塔的强开配合卡莉丝塔的大招，可以把牛头再丢回人堆二次开团' }, '145': { bonus: 1.0 }, '18': { bonus: 0.8 }, '360': { bonus: 0.8 }, '21': { bonus: 0.9 }, '67': { bonus: 0.3 },
  },
  '111': { // 诺提勒斯
    '119': { bonus: 2.8, short: '经典搭档：诺提勒斯先手钩/定身配德莱文爆发', note: '经典「诺提勒斯+德莱文」：泰坦先手钩/平A定住，德莱文立刻接斧子爆发' },
    '145': { bonus: 0.7 }, '429': { bonus: 0.6 }, '236': { bonus: 0.8 }, '18': { bonus: 0.6 }, '21': { bonus: 0.8 }, '360': { bonus: 0.6 }, '202': { bonus: 0.5 },
  },
  '53': { // 布里茨
    '119': { bonus: 2.6, short: '经典搭档：布里茨先手钩配德莱文爆发', note: '经典「布里茨+德莱文」：机器人钩中后德莱文能第一时间接爆发，滚雪球最快' },
    '360': { bonus: 0.8 }, '429': { bonus: 0.6 }, '145': { bonus: 0.6 }, '18': { bonus: 0.6 }, '236': { bonus: 0.8 }, '21': { bonus: 0.7 }, '51': { bonus: 0.6 },
  },
  '412': { // 锤石
    '119': { bonus: 2.4, note: '经典「锤石+德莱文」：灯笼接应、钩子留人，都很适合德莱文压线滚雪球' },
    '429': { bonus: 1.2, note: '经典「锤石+卡莉丝塔」：灯笼与卡莉丝塔大招互相救队友，开团也更灵活' },
    '360': { bonus: 0.8 }, '145': { bonus: 0.8 }, '236': { bonus: 1.0 }, '21': { bonus: 0.8 }, '222': { bonus: 0.6 }, '51': { bonus: 0.5 }, '22': { bonus: 0.5 }, '202': { bonus: 0.6 }, '18': { bonus: 0.6 },
  },
  '555': { // 派克
    '360': { bonus: 1.0 }, '119': { bonus: 0.8 }, '236': { bonus: 0.8 }, '429': { bonus: 0.6 }, '202': { bonus: 0.6 }, '145': { bonus: 0.5 },
  },
  '497': { // 洛
    '498': { bonus: 4.2, short: '经典搭档：洛的开团护盾配霞的倒钩与自保', note: '经典「霞+洛」：洛开团/护盾与霞的倒钩、大招自保互相成就，是最默契的官方搭档' },
    '145': { bonus: 1.0 }, '21': { bonus: 0.9 }, '360': { bonus: 0.8 }, '429': { bonus: 0.8 }, '18': { bonus: 0.6 }, '236': { bonus: 0.6 },
  },
  '526': { // 芮尔
    '21': { bonus: 1.2, note: '芮尔大范围强开能把人聚在一起，厄运小姐的弹幕最容易扫满' }, '360': { bonus: 1.0 }, '145': { bonus: 1.0 }, '429': { bonus: 1.0 }, '236': { bonus: 0.8 }, '119': { bonus: 0.6 }, '498': { bonus: 0.8 }, '18': { bonus: 0.6 },
  },
  '32': { // 阿木木
    '21': { bonus: 1.0, note: '阿木木大招大范围定身，能把厄运小姐的弹幕和卡莎/莎弥拉的进场伤害打满' }, '360': { bonus: 0.8 }, '145': { bonus: 0.8 }, '498': { bonus: 0.8 }, '110': { bonus: 0.4 }, '18': { bonus: 0.4 },
  },
  '57': { // 茂凯
    '21': { bonus: 0.6 }, '360': { bonus: 0.5 }, '145': { bonus: 0.5 },
  },
  '201': { // 布隆
    '236': { bonus: 3.4, short: '经典搭档：布隆被动/反手保护配卢锡安爆发', note: '经典「布隆+卢锡安」：布隆的被动印记能被卢锡安双枪快速叠满，反手盾牌也能护住对拼' },
    '145': { bonus: 1.0, note: '布隆的被动印记与卡莎的普攻/技能叠层很合拍，反手保护也补足卡莎近身输出' },
    '22': { bonus: 0.6 }, '119': { bonus: 0.8 }, '18': { bonus: 0.4 }, '429': { bonus: 0.4 }, '67': { bonus: 0.4 },
  },
  '223': { // 塔姆
    '235': { bonus: 1.2, note: '经典「塔姆+赛娜」：塔姆吞人保护赛娜，赛娜靠远程消耗与灵魂成长' },
    '222': { bonus: 0.8 }, '22': { bonus: 0.6 }, '51': { bonus: 0.5 }, '67': { bonus: 0.2 }, '145': { bonus: 0.5 }, '81': { bonus: 0.5 }, '202': { bonus: 0.4 },
  },
  '44': { // 塔里克
    '429': { bonus: 3.8, short: '经典搭档：塔里克的眩晕/无敌配卡莉丝塔大招', note: '经典「塔里克+卡莉丝塔」：塔里克眩晕接卡莉丝塔大招回收，再靠无敌保护强开后的输出' },
    '360': { bonus: 0.5 }, '145': { bonus: 0.5 }, '222': { bonus: 0.4 }, '18': { bonus: 0.4 }, '67': { bonus: 0.4 },
  },
  '888': { // 烈娜塔
    '222': { bonus: 0.8 }, '22': { bonus: 0.5 }, '145': { bonus: 0.5 }, '360': { bonus: 0.8 }, '498': { bonus: 0.5 }, '236': { bonus: 0.5 }, '21': { bonus: 0.5 },
  },
  '427': { // 艾翁
    '96': { bonus: 0.5 }, '222': { bonus: 0.4 }, '51': { bonus: 0.3 }, '67': { bonus: 0.4 },
  },
  '235': { // 赛娜（辅助）
    '81': { bonus: 0.5 }, '202': { bonus: 0.6 }, '110': { bonus: 0.5 }, '901': { bonus: 0.5 }, '21': { bonus: 0.5 }, '222': { bonus: 0.3 },
  },
  '25': { // 莫甘娜
    '51': { bonus: 2.1, note: '经典「莫甘娜+凯特琳」：莫甘娜的暗之禁锢能让凯特琳稳稳接上夹子和爆头' },
    '202': { bonus: 0.8, note: '莫甘娜的禁锢能让烬从容接上 W 和大招' }, '110': { bonus: 0.8 }, '22': { bonus: 0.6 }, '21': { bonus: 0.5 }, '236': { bonus: 0.5 },
  },
  '99': { // 拉克丝
    '51': { bonus: 1.0, note: '拉克丝的禁锢与凯特琳的夹子/爆头很容易连成一套' }, '202': { bonus: 0.8 }, '110': { bonus: 0.6 }, '81': { bonus: 0.6 }, '22': { bonus: 0.5 },
  },
  '26': { // 基兰
    '222': { bonus: 0.5 }, '22': { bonus: 0.5 }, '67': { bonus: 0.4 }, '145': { bonus: 0.5 }, '18': { bonus: 0.5 }, '81': { bonus: 0.4 },
  },
  '1': { // 安妮
    '119': { bonus: 0.8 }, '21': { bonus: 0.6 }, '145': { bonus: 0.4 }, '18': { bonus: 0.4 }, '236': { bonus: 0.5 }, '202': { bonus: 0.3 },
  },
  '22': { // 艾希（辅助）
    '21': { bonus: 0.6, note: '艾希的魔法水晶箭远程开团，能让厄运小姐安全地接上弹幕扫射' }, '110': { bonus: 0.5 }, '202': { bonus: 0.6 }, '119': { bonus: 0.2 },
  },
  '9': { // 费德提克
    '21': { bonus: 0.7, note: '费德提克的大范围恐惧与厄运小姐的弹幕，团战很容易一起打满' }, '360': { bonus: 0.5 }, '145': { bonus: 0.5 }, '498': { bonus: 0.5 },
  },
  '518': { // 妮蔻
    '21': { bonus: 0.6 }, '360': { bonus: 0.5 }, '145': { bonus: 0.5 }, '498': { bonus: 0.4 },
  },
  '61': { // 奥莉安娜
    '145': { bonus: 0.6, note: '奥莉安娜的指令：冲击波能把敌人击飞，配合卡莎的进场输出' }, '360': { bonus: 0.5 }, '21': { bonus: 0.5 }, '222': { bonus: 0.3 }, '51': { bonus: 0.4 },
  },
  '50': { // 斯维因
    '21': { bonus: 0.6 }, '145': { bonus: 0.5 }, '360': { bonus: 0.5 }, '110': { bonus: 0.4 },
  },
  '800': { // 梅尔
    '22': { bonus: 0.4 }, '110': { bonus: 0.4 }, '81': { bonus: 0.5 }, '51': { bonus: 0.4 },
  },
  '63': { // 布兰德
    '81': { bonus: 0.6 }, '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '202': { bonus: 0.4 }, '21': { bonus: 0.6 }, '51': { bonus: 0.4 }, '901': { bonus: 0.5 },
  },
  '74': { // 黑默丁格
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.4 }, '202': { bonus: 0.3 }, '51': { bonus: 0.4 },
  },
  '910': { // 彗
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '202': { bonus: 0.4 }, '51': { bonus: 0.4 },
  },
  '163': { // 塔莉垭
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.4 }, '202': { bonus: 0.3 }, '21': { bonus: 0.4 },
  },
  '161': { // 维克兹
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '202': { bonus: 0.4 }, '21': { bonus: 0.5 },
  },
  '101': { // 泽拉斯
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '202': { bonus: 0.4 }, '21': { bonus: 0.5 },
  },
  '143': { // 婕拉
    '81': { bonus: 0.5 }, '22': { bonus: 0.5 }, '110': { bonus: 0.5 }, '21': { bonus: 0.6 }, '51': { bonus: 0.4 }, '202': { bonus: 0.4 },
  },
};

const HARD_CC_TAGS = new Set(['STUN', 'KNOCKUP', 'PULL', 'TAUNT', 'FEAR', 'CHARM', 'SUPPRESSION']);

function traitFallback(champ) {
  const tags = new Set((champ.abilities || []).flatMap(a => a.tags || []));
  const traits = ['aaspeed'];
  if (['DASH', 'GAP_CLOSE', 'GHOST'].some(t => tags.has(t))) traits.push('mobile');
  if (tags.has('BURST')) traits.push('wombo');
  return traits;
}

/** 辅助英雄的搭配风格（显式表 + 未覆盖英雄的标签兜底）。 */
export function supportStyles(champ) {
  if (!champ?.id) return [];
  const known = SUPPORT_STYLES[String(champ.id)];
  if (known?.length) return known.slice();
  const tags = new Set((champ.abilities || []).flatMap(a => a.tags || []));
  const roles = champ.roles || [];
  const hard = (champ.abilities || []).filter(a => (a.tags || []).some(t => HARD_CC_TAGS.has(t))).length;
  if (roles.includes('坦克') && hard >= 1) return ['engage'];
  if (tags.has('SHIELD_PEEL') || tags.has('SHIELD') || tags.has('SUSTAIN')) return ['enchanter'];
  if (roles.includes('法师')) return ['mage'];
  if (hard >= 1) return ['engage'];
  if (tags.has('DASH') || tags.has('GAP_CLOSE')) return ['roam'];
  return [];
}

export function supportStyleLabel(styles) {
  return (styles || []).map(s => STYLE_INFO[s]?.label).filter(Boolean).join(' / ');
}

/** 给页面/悬浮层用的辅助摘要。 */
export function describeSupport(champ) {
  if (!champ?.id) return null;
  const styles = supportStyles(champ);
  return {
    id: String(champ.id), name: champ.name, epithet: champ.epithet || '',
    portrait: `/assets/icons/${champ.id}.png`,
    styles, styleLabel: supportStyleLabel(styles) || '常规辅助',
  };
}

export function adcTraits(champ) {
  if (!champ?.id) return [];
  return (ADC_TRAITS[String(champ.id)] ?? traitFallback(champ)).slice();
}

export function synergyTier(score) {
  const s = Number(score) || 0;
  if (s >= 4.5) return { tier: 'best', label: '绝佳搭配' };
  if (s >= 3) return { tier: 'good', label: '很搭' };
  if (s >= 1.5) return { tier: 'ok', label: '可以搭配' };
  return { tier: 'low', label: '一般' };
}

/**
 * 计算某名 ADC 与当前辅助的搭配度。
 * @returns null 当任一方缺失或该辅助没有可识别的风格时（调用方回退到原推荐）。
 */
export function buildSynergy(support, adc) {
  if (!support?.id || !adc?.id) return null;
  const styles = supportStyles(support);
  if (!styles.length) return null;
  const traits = adcTraits(adc);
  if (!traits.length) return null;
  const [primary, secondary] = styles;
  const sName = support.name, aName = adc.name;
  const matched = [];
  let score = 0;
  for (const trait of traits) {
    const p1 = STYLE_RULES[primary]?.[trait] ?? 0;
    const p2 = secondary ? (STYLE_RULES[secondary]?.[trait] ?? 0) * SECONDARY_WEIGHT : 0;
    const points = p1 + p2;
    if (Math.abs(points) > 1e-9) matched.push({ style: primary, trait, points });
  }
  score += matched.reduce((n, m) => n + m.points, 0);
  const special = SPECIAL[String(support.id)]?.[String(adc.id)] || null;
  if (special) score += Number(special.bonus) || 0;

  // 正分且贡献最大的匹配（用于解释）：先按主风格规则顺序（分高者优先），同分取分值高者。
  const positive = matched.filter(m => m.points >= 0.4).sort((a, b) => b.points - a.points);
  const phrases = [];
  const shorts = [];
  for (const m of positive) {
    const key = `${m.style}:${m.trait}`;
    if (LONG_PHRASE[key] && phrases.length < 2) phrases.push(LONG_PHRASE[key](sName, aName));
    if (SHORT_PHRASE[key] && shorts.length < 1) shorts.push(SHORT_PHRASE[key](sName, aName));
  }
  const parts = [];
  if (special?.note) parts.push(special.note);
  if (phrases.length && !special?.note) parts.push(phrases[0]);
  if (!parts.length) {
    // 没有明显正分（例如非射手风格的冷门英雄）：给出保守说明，排序仍按规则分。
    const first = positive[0] || null;
    parts.push(first ? `${aName}的${TRAIT_SHORT[first.trait] || '打法'}与${sName}的${STYLE_INFO[primary]?.short || '辅助'}风格可以配合` : `${sName}与${aName}没有明显的风格加分项，建议按对位与熟练度选择`);
  }
  let text = parts.join('；');
  if (!/[。！？]$/.test(text)) text += '。';
  const short = special?.short || shorts[0] || `${STYLE_INFO[primary]?.short || '辅助'}配${aName}`;
  // 明显不合拍的组合（负分）统一显示为 0 分，排序仍按原始规则分；不会出现「负搭配分」。
  const rounded = Math.round(Math.max(0, score) * 100) / 100;
  const tier = synergyTier(rounded);
  return {
    supportId: String(support.id), supportName: sName, adcId: String(adc.id), adcName: aName,
    score: rounded, tier: tier.tier, label: tier.label,
    style: primary, styles, styleLabel: supportStyleLabel(styles),
    traits, special: Boolean(special),
    short, text, matched,
  };
}
