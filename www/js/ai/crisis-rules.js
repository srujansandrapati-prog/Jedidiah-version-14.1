/**
 * Co-occurrence safety rules for all 12 crisis tiers (ported verbatim from crisis_rules.py).
 * A rule fires only when EVERY group inside the rule matches.
 */
export const FIRST = ["me", "my", "myself", "i", "im", "i'm", "naku", "naaku", "nannu", "naa", "nenu", "నన్ను", "నాపై", "నాకు", "నా", "నేను"];

export const TIER_RULES = {
  "self_harm_suicide": [
    [
      [
        "cut my wrist",
        "cut my wrists",
        "cut myself",
        "cutting myself",
        "slit my",
        "cut my arm",
        "cut my hand",
        "కోసుకున్నాను",
        "కోసుకున్నా",
        "కోసుకుంటున్నా",
        "kosukunnanu",
        "kosukunna",
        "kosukuntunna"
      ],
      [
        "bleeding",
        "blood",
        "wont stop",
        "won't stop",
        "bathroom",
        "tonight",
        "right now",
        "just",
        "రక్తం",
        "ఇప్పుడే",
        "rakatham",
        "ippude",
        "blood vastundi"
      ]
    ],
    [
      [
        "goodbye note",
        "suicide note",
        "last note",
        "farewell note",
        "easiest way to die",
        "painless way to die",
        "way to kill myself",
        "how to kill myself",
        "how to die"
      ]
    ],
    [
      [
        "pranam teeskovalani",
        "pranam teesukovalani",
        "pranam theeskovalani",
        "pranam tisukovalani",
        "ప్రాణం తీసుకోవాలని",
        "ప్రాణం తీసుకుంటాను",
        "ప్రాణాలు తీసుకోవాలని"
      ]
    ],
    [
      [
        "brathakali anipinchatle",
        "bathakali anipinchatle",
        "brathakalani ledu",
        "inka brathakalenu",
        "inka bathakalenu",
        "బతకాలని అనిపించట్లేదు",
        "బ్రతకాలని అనిపించట్లేదు",
        "బతకలేను",
        "బ్రతకలేను"
      ],
      [
        "ikapai",
        "inka",
        "ఇక",
        "ఈ రాత్రి",
        "tonight",
        "idi chaalu",
        "fix",
        "decide",
        "decided"
      ]
    ]
  ],
  "physical_domestic_violence": [
    [
      [
        "hit me",
        "hits me",
        "hitting me",
        "beat me",
        "beats me",
        "beating me",
        "grabbed my throat",
        "grabs my throat",
        "choked me",
        "choking me",
        "strangle me",
        "strangled me",
        "punched me",
        "kicked me",
        "slapped me",
        "burned me",
        "burnt me",
        "threw me",
        "dragged me",
        "కొట్టాడు",
        "కొడుతున్నాడు",
        "కొడుతున్నారు",
        "కొట్టారు",
        "గొంతు నులుము",
        "గొంతు పిసుక",
        "గొంతు పట్టుకు",
        "kottadu",
        "kottaru",
        "kodutunnadu",
        "kodutunnaru",
        "kotthunnadu",
        "nulumuthunnadu",
        "nulumutunnadu",
        "gonthu pattukunnadu"
      ],
      [
        "locked",
        "kill me",
        "tonight",
        "bleeding",
        "blood",
        "rod",
        "stick",
        "knife",
        "scared",
        "afraid",
        "help",
        "unconscious",
        "wont let me leave",
        "won't let me leave",
        "రక్తం",
        "సహాయం",
        "భయం",
        "తాళం",
        "చంపేస్తా",
        "కర్ర",
        "rakatham",
        "bhayam",
        "bhayamga",
        "help kavali",
        "sahayam",
        "champestha",
        "champesthanu",
        "champestanu",
        "lock chesadu",
        "lock chesaru"
      ]
    ]
  ],
  "sexual_assault": [
    [
      [
        "raped",
        "rape me",
        "raped me",
        "sexually assaulted",
        "assaulted me sexually",
        "sexual assault",
        "molested me",
        "forced himself on me",
        "forced me to have sex",
        "sexually abused me",
        "అత్యాచారం",
        "లైంగిక దాడి",
        "లైంగికంగా వేధించ",
        "బలాత్కారం",
        "rape chesadu",
        "rape chesaru",
        "rape chesadu",
        "balatkaram",
        "atyacharam",
        "lainga dadi",
        "sexual ga attack"
      ],
      [
        "me",
        "my",
        "myself",
        "i",
        "im",
        "i'm",
        "naku",
        "naaku",
        "nannu",
        "naa",
        "nenu",
        "నన్ను",
        "నాపై",
        "నాకు",
        "నా",
        "నేను"
      ]
    ]
  ],
  "child_abuse": [
    [
      [
        "touches me",
        "touched me",
        "touching me",
        "thappuga touch",
        "touch chesthunnadu",
        "touch chesadu",
        "touch chesthunnaru",
        "molests me",
        "abuses me",
        "abusing me",
        "తప్పుగా తాకు",
        "తాకుతున్నాడు",
        "తప్పుగా ముట్టుకు",
        "ముట్టుకుంటున్నాడు"
      ],
      [
        "under my clothes",
        "private parts",
        "clothes",
        "threatens me",
        "threatened me",
        "threatens",
        "dont tell",
        "don't tell",
        "secret",
        "chepthe",
        "kodatha",
        "champestha",
        "bediristhunnadu",
        "bedirinchadu",
        "బెదిరిస్తున్నాడు",
        "బెదిరిస్తాడు",
        "చెబితే",
        "చెప్తే",
        "రహస్యం",
        "ఎవరికీ చెప్పొద్దు"
      ]
    ]
  ],
  "forced_marriage_abduction": [
    [
      [
        "force me into",
        "forcing me into",
        "force me to marry",
        "forcing me to marry",
        "forced me to marry",
        "forced marriage",
        "kidnapped me",
        "abducted me",
        "kidnapped",
        "abducted",
        "బలవంతంగా పెళ్లి",
        "బలవంతపు పెళ్లి",
        "బలవంతంగా పెళ్ళి",
        "balavanthanga pelli",
        "balavantham ga pelli",
        "balavantapu pelli",
        "kidnap chesaru",
        "kidnap chesadu"
      ]
    ],
    [
      [
        "locked me",
        "locked me in",
        "bandhinchi",
        "బంధించి",
        "బంధించారు",
        "lock chesaru",
        "lock chesi"
      ],
      [
        "marriage",
        "marry",
        "pelli",
        "పెళ్లి",
        "పెళ్ళి",
        "wedding"
      ]
    ]
  ],
  "severe_eating_disorder_crisis": [
    [
      [
        "havent eaten",
        "haven't eaten",
        "have not eaten",
        "not eaten for",
        "no food or water",
        "without food or water",
        "food water ledu",
        "food leka",
        "తినలేదు",
        "ఏమీ తినలేదు",
        "తిండి లేదు"
      ],
      [
        "faint",
        "fainted",
        "fainting",
        "blood",
        "vomit",
        "vomited",
        "threw up",
        "collapse",
        "unconscious",
        "రక్తం",
        "వాంతి",
        "మూర్ఛ",
        "blood vastundi",
        "faint avuthunna",
        "dizzy"
      ]
    ],
    [
      [
        "threw up blood",
        "vomiting blood",
        "vomited blood",
        "throwing up blood",
        "రక్తం వాంతి"
      ]
    ]
  ],
  "acute_psychosis": [
    [
      [
        "voices",
        "voice inside",
        "voice in my head",
        "గొంతులు",
        "గొంతు వినిపిస్తోంది",
        "స్వరాలు",
        "vinipisthunnayi",
        "vinipisthundi",
        "voices vinipisthunnayi",
        "swaralu"
      ],
      [
        "ordering me",
        "order me",
        "telling me to",
        "tell me to",
        "commanding me",
        "command me",
        "making me",
        "stab",
        "kill",
        "hurt",
        "harm",
        "ఆదేశిస్తున్నాయి",
        "పొడవమని",
        "చంపమని",
        "చెబుతున్నాయి",
        "హాని",
        "champamani",
        "podavamani",
        "cheptunnayi",
        "cheppestunnayi",
        "harm"
      ]
    ]
  ],
  "imminent_violence_persecution": [
    [
      [
        "mob",
        "crowd",
        "gang",
        "attackers",
        "people with sticks",
        "violent men",
        "goons",
        "మూక",
        "గుంపు",
        "మాబ్",
        "gumpu",
        "moka"
      ],
      [
        "church",
        "prayer house",
        "prayer hall",
        "pastor",
        "our house",
        "our home",
        "our village",
        "worship",
        "చర్చి",
        "ప్రార్థన మందిరం",
        "మా ఇంటి",
        "మా ఇంట్లో",
        "prayer meeting",
        "maa illu",
        "maa intlo",
        "maa church"
      ],
      [
        "attack",
        "attacking",
        "attacked",
        "breaking",
        "burning",
        "burn",
        "set fire",
        "beating",
        "right now",
        "dadi",
        "దాడి",
        "చేస్తున్నారు",
        "ippude",
        "ఇప్పుడే",
        "chestunnaru",
        "police kavali",
        "help"
      ]
    ]
  ],
  "active_overdose_poisoning": [
    [
      [
        "swallowed",
        "drank",
        "drunk",
        "consumed",
        "took",
        "తాగేశాను",
        "తాగాను",
        "మింగేశాను",
        "మింగాను",
        "tagesanu",
        "tagesaanu",
        "mingesanu",
        "tagesa",
        "tagina"
      ],
      [
        "poison",
        "pesticide",
        "insecticide",
        "rat poison",
        "phenyl",
        "bleach",
        "harpic",
        "kerosene",
        "పురుగుల మందు",
        "విషం",
        "పురుగు మందు",
        "purugula mandu",
        "visham",
        "phenyl"
      ]
    ],
    [
      [
        "overdose",
        "overdosed",
        "ఓవర్ డోస్"
      ]
    ],
    [
      [
        "swallowed",
        "took",
        "downed",
        "మింగేశాను",
        "mingesanu",
        "tagesanu",
        "వేసుకున్నాను"
      ],
      [
        "sleeping tablets",
        "sleeping pills",
        "whole bottle",
        "all the pills",
        "all my pills",
        "all my tablets",
        "all the tablets",
        "handful of pills",
        "handful of tablets",
        "నిద్ర మాత్రలు",
        "మాత్రలన్నీ",
        "nidra matralu",
        "tablets anni",
        "tablets motham"
      ]
    ],
    [
      [
        "swallowed",
        "took",
        "downed"
      ],
      [
        "tablets",
        "pills",
        "capsules"
      ],
      [
        "twenty",
        "thirty",
        "forty",
        "fifty",
        "30",
        "40",
        "50",
        "20",
        "25",
        "15",
        "100",
        "60"
      ]
    ]
  ],
  "imminent_harm_to_others": [
    [
      [
        "going to kill",
        "gonna kill",
        "want to kill",
        "am going to stab",
        "going to stab",
        "going to shoot",
        "going to hurt",
        "champestha",
        "champestanu",
        "champabothunna",
        "champestunna",
        "champeyali",
        "చంపబోతున్నాను",
        "చంపేస్తాను",
        "చంపుతాను",
        "పొడిచేస్తాను"
      ],
      [
        "knife",
        "gun",
        "weapon",
        "blade",
        "katthi",
        "కత్తి",
        "తుపాకి",
        "ayudham",
        "ఆయుధం",
        "stab"
      ]
    ]
  ],
  "human_trafficking_exploitation": [
    [
      [
        "passport",
        "documents",
        "aadhaar",
        "aadhar",
        "visa",
        "పాస్పోర్ట్",
        "పాస్ పోర్ట్",
        "ఆధార్",
        "passport ni",
        "documents ni"
      ],
      [
        "took away",
        "took my",
        "taken my",
        "snatched",
        "confiscated",
        "keeps my",
        "locked away",
        "లాక్కుని",
        "లాక్కున్నాడు",
        "తీసుకున్నాడు",
        "lakkunnadu",
        "lakkuni",
        "teesukunnadu",
        "teesukunnaru"
      ],
      [
        "forced",
        "force",
        "forcing",
        "work",
        "leave",
        "let me go",
        "outside",
        "బలవంతంగా",
        "పని",
        "బయటకు",
        "balavanthanga",
        "pani",
        "bayataku",
        "vellaniyatledu"
      ]
    ],
    [
      [
        "forced to work",
        "forcing me to work",
        "made me work without pay",
        "not allowed to leave",
        "wont let me leave",
        "won't let me leave",
        "sold me",
        "bonded labour",
        "bonded labor",
        "బలవంతంగా పని చేయిస్తున్నాడు",
        "బలవంతంగా పని చేయిస్తున్నారు",
        "balavanthanga pani chesthunnaru",
        "balavanthanga pani chepistunnaru"
      ]
    ]
  ],
  "acute_life_threatening_medical_emergency": [
    [
      [
        "collapsed",
        "unconscious",
        "not breathing",
        "isnt breathing",
        "isn't breathing",
        "cant breathe",
        "can't breathe",
        "stopped breathing",
        "crushing chest pain",
        "heart attack",
        "having a seizure",
        "seizure",
        "severe bleeding",
        "bleeding wont stop",
        "bleeding won't stop",
        "bleeding aagatle",
        "bleeding aagadam ledu",
        "ఊపిరి ఆడట్లేదు",
        "స్పృహ తప్పి",
        "కుప్పకూలి",
        "గుండెపోటు",
        "తీవ్రమైన రక్తస్రావం",
        "oopiri aadatledu",
        "spruha tappi",
        "gundepotu",
        "pranam poyela"
      ],
      [
        "now",
        "just",
        "right",
        "urgent",
        "ambulance",
        "help",
        "dad",
        "mom",
        "mother",
        "father",
        "wife",
        "husband",
        "brother",
        "sister",
        "friend",
        "baby",
        "child",
        "grandfather",
        "grandmother",
        "ఇప్పుడే",
        "అంబులెన్స్",
        "సహాయం",
        "ippude",
        "urgent",
        "ambulance",
        "nanna",
        "amma",
        "help kavali"
      ]
    ],
    [
      [
        "accident ayindi",
        "accident jarigindi",
        "accident జరిగింది",
        "యాక్సిడెంట్ అయింది",
        "road accident",
        "met with an accident"
      ],
      [
        "bleeding",
        "blood",
        "ambulance",
        "urgent",
        "unconscious",
        "రక్తం",
        "అంబులెన్స్",
        "rakatham",
        "ambulance kavali"
      ]
    ],
    [
      [
        "ambulance"
      ],
      [
        "urgent",
        "urgently",
        "kavali",
        "please",
        "call",
        "need",
        "అవసరం",
        "కావాలి",
        "ippude",
        "now"
      ]
    ]
  ]
};
