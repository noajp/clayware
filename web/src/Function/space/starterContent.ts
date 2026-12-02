import type { Locale } from '@/Function/i18n/locales';

// What a brand-new Space starts with: one Domain whose Objects walk through
// setup, and one Vision whose Portfolios point at those Objects — so the first
// thing a person sees is the product's own model, filled in. It is
// ordinary data once written; the owner edits or deletes it like anything else.

export interface StarterElement {
  title: string;
  description: string;
}

export interface StarterObject {
  /** Stable handle a Portfolio uses to name the Object it draws on. */
  key: string;
  name: string;
  description: string;
  elements: StarterElement[];
}

export interface StarterPortfolio {
  name: string;
  description: string;
  objectKeys: string[];
}

/** A Portfolio at the top of the Vision and the Portfolios nested in it. */
export interface StarterPortfolioGroup {
  name: string;
  description: string;
  children: StarterPortfolio[];
}

export interface StarterContent {
  domain: { name: string; identifier: string; description: string };
  objects: StarterObject[];
  /** What the Space aims for. */
  vision: { name: string; description: string };
  portfolios: StarterPortfolioGroup[];
}

const ja: StarterContent = {
  domain: {
    name: '初期設定',
    identifier: 'SETUP',
    description: 'Clayware の設定と使い方を、実際の Object と Element で確かめるための Domain です。終わったら削除してかまいません。',
  },
  objects: [
    {
      key: 'concepts',
      name: 'はじめに — Clayware の考え方',
      description: 'Clayware が組織の活動をどう捉えるかを知る。',
      elements: [
        { title: 'Clay に仕事を頼む', description: 'レールの一番上の Clay を押すと、どの画面からでも Agent のチャットが開きます。Clay が計画を立てて作業を進め、判断と承認が要るところだけを人に回します。' },
        { title: 'Clay・Activity・Sustainment を知る', description: 'Space の中には三つがあります。Clay には言葉で仕事を頼みます。Activity は、達成したいことから実行までの仕事です。Sustainment は経理・CRM など会社ごとに作る業務アプリで、レールの Activity の下に並びます。' },
        { title: 'Vision → Portfolio → Object → Element の階層を理解する', description: 'Vision は Space の目指す姿、Portfolio はそれを勝ち取る筋道、Object は Element をまとめる持ち場（プロジェクトに近い）、Element は実行の単位です。いま見ているこの行が Element です。' },
        { title: 'この Element を完了にしてみる', description: 'ステータスを変更すると、Object の進捗に反映されます。' },
        { title: '⌘K でコマンドパレットを開く', description: '検索と画面の移動は ⌘K からまとめて行えます。' },
      ],
    },
    {
      key: 'space',
      name: 'Space を整える',
      description: 'チームで使い始めるための設定。',
      elements: [
        { title: '表示テーマと言語を選ぶ', description: '設定から、テーマ（Midnight など）と表示言語を変更できます。' },
        { title: 'メンバーを招待する', description: 'Space にメンバーを招待すると、Workspace 公開の Domain を一緒に見られるようになります。' },
        { title: 'AI エージェントを Worker として追加する', description: 'Worker には人と AI エージェントの 2 種類があります。AI エージェントにも Element を割り当てられます。' },
        { title: '通知の受け取り方を決める', description: '設定から、どの出来事を通知で受け取るかを選べます。' },
      ],
    },
    {
      key: 'execution',
      name: 'Object と Element を試す',
      description: '日々の行動を Element にする。',
      elements: [
        { title: '自分たちの Domain を作る', description: '会社、部署、プロジェクト群など、Object を置く場所ごとに Domain を作ります。' },
        { title: 'Object を作り、Element を追加する', description: 'Object は Domain に置き、Portfolio に結びつけます。入れ子にはできませんが、複数の Portfolio に入れられます。' },
        { title: 'Element に担当・期限・優先度を設定する', description: '担当・期限・進捗・依存は Object と Element で扱います。' },
        { title: 'Property を定義する', description: 'Object ごとに独自の項目（Property）を定義し、Element に値を持たせられます。' },
        { title: '表示を切り替える', description: '同じ Element を、リスト以外の表示でも見られます。' },
      ],
    },
    {
      key: 'strategy',
      name: 'Portfolio と結びつける',
      description: '意図と行動を行き来できるようにする。',
      elements: [
        { title: 'Vision を書く', description: 'Vision に Space が目指す姿を書き、その下に、それを勝ち取る筋道を Portfolio として置きます。Portfolio は入れ子にできます。' },
        { title: 'Portfolio を作り、Object を結びつける', description: 'Portfolio は目的・前提・意思決定・成功条件を持ちます。担当や進捗は持たず、結びつけた Object の実行状況を参照します。' },
        { title: '成功条件を数値で置く', description: 'Portfolio に測定できる成功条件を置くと、目標と実績の差を追えます。' },
        { title: 'Portfolio と Object を行き来する', description: 'Portfolio からは配下の Object を、Object からは貢献先の Portfolio を開けます。' },
      ],
    },
    {
      key: 'sustainment',
      name: '仕事道具を使う',
      description: 'Notebook・Table・Calendar・Workload を一通り触る。',
      elements: [
        { title: 'Notebook にノートを書く', description: '文章は Note に残します。' },
        { title: 'Table を作る', description: '任意の分類でデータを整理・分析するには Table を使います。' },
        { title: 'Calendar で予定を確認する', description: '期限のある Element と予定を日付で見渡せます。プロフィールから開きます。' },
        { title: 'Workload で負荷を見る', description: '誰にどれだけ仕事が乗っているかを確認できます。' },
      ],
    },
  ],
  vision: {
    name: 'アプリの使い方をマスターする',
    description: 'チームの全員が、目的（Portfolio）と実行（Element）を Clayware の上で行き来できる。',
  },
  portfolios: [
    {
      name: '基本を身につける',
      description: '考え方を理解し、Space を使える状態にする。',
      children: [
        { name: 'Clayware の考え方を理解する', description: 'Space の中の三つと Vision → Portfolio → Object → Element の階層を、自分の言葉で説明できるようになる。', objectKeys: ['concepts'] },
        { name: 'Space を使える状態にする', description: 'メンバー・AI エージェント・通知・表示を整え、チームで使い始められるようにする。', objectKeys: ['space'] },
      ],
    },
    {
      name: '実務で使いこなす',
      description: '実際の仕事を Clayware に乗せ、意図と結びつける。',
      children: [
        { name: '日々の実行を Element にする', description: '自分たちの Object と Element を作り、担当と期限を持たせる。', objectKeys: ['execution'] },
        { name: '意図と実行を結びつける', description: 'Vision の下に Portfolio を置いて Object を結びつけ、目的と実行状況を行き来できるようにする。', objectKeys: ['strategy'] },
        { name: '仕事道具を活用する', description: 'Notebook・Table・Calendar・Workload を日常の仕事に組み込む。', objectKeys: ['sustainment'] },
      ],
    },
  ],
};

const en: StarterContent = {
  domain: {
    name: 'Getting started',
    identifier: 'SETUP',
    description: 'A Domain for trying out Clayware\'s setup and concepts with real Objects and Elements. Delete it once you are done.',
  },
  objects: [
    {
      key: 'concepts',
      name: 'Start here — how Clayware thinks',
      description: 'How Clayware models an organisation\'s activity.',
      elements: [
        { title: 'Ask Clay to do a piece of work', description: 'Select Clay at the top of the rail to open the Agent chat from any screen. Clay plans the work and does it, and sends only judgments and approvals to people.' },
        { title: 'Learn the three parts: Clay, Activity, Sustainment', description: 'A Space holds three things. You ask Clay for work in words. Activity is the work itself, from what to achieve to carrying it out. Sustainment holds your company\'s own business apps, such as Accounting or CRM, listed under Activity on the rail.' },
        { title: 'Understand Vision → Portfolio → Object → Element', description: 'A Vision is what the Space aims to become, a Portfolio is a way to get there, an Object holds the Elements of one project, and an Element is a unit of execution. This row is an Element.' },
        { title: 'Mark this Element as done', description: 'Changing the status updates the Object\'s progress.' },
        { title: 'Open the command palette with ⌘K', description: 'Search and navigation both live behind ⌘K.' },
      ],
    },
    {
      key: 'space',
      name: 'Set up your Space',
      description: 'Settings for starting as a team.',
      elements: [
        { title: 'Choose a theme and language', description: 'Settings let you change the theme (Midnight and others) and the display language.' },
        { title: 'Invite members', description: 'Members you invite to the Space can see its Workspace-visible Domains with you.' },
        { title: 'Add an AI agent as a Worker', description: 'A Worker is either a person or an AI agent. Elements can be assigned to AI agents too.' },
        { title: 'Decide how you get notified', description: 'Settings let you choose which events reach you as notifications.' },
      ],
    },
    {
      key: 'execution',
      name: 'Try Objects and Elements',
      description: 'Put day-to-day work on the board.',
      elements: [
        { title: 'Create your own Domain', description: 'Create a Domain for each place Objects are kept — a company, a department, a project portfolio.' },
        { title: 'Create an Object and add Elements', description: 'An Object is kept in a Domain and linked to Portfolios. Objects do not nest, but one can be in several Portfolios.' },
        { title: 'Set an assignee, due date and priority on an Element', description: 'Assignees, due dates, progress and dependencies belong to Objects and Elements.' },
        { title: 'Define a Property', description: 'Each Object can define its own fields (Properties), and Elements hold the values.' },
        { title: 'Switch the view', description: 'The same Elements can be shown in views other than the list.' },
      ],
    },
    {
      key: 'strategy',
      name: 'Connect to a Portfolio',
      description: 'Move between intent and action.',
      elements: [
        { title: 'Write the Vision', description: 'The Vision says what the Space aims for. Under it, add the Portfolios that win it; Portfolios can nest.' },
        { title: 'Create a Portfolio and link Objects', description: 'A Portfolio holds purpose, assumptions, decisions and success conditions. It has no assignee or progress of its own — it reads those from its linked Objects.' },
        { title: 'Set a measurable success condition', description: 'A measurable condition on a Portfolio lets you track the gap between target and actual.' },
        { title: 'Move between a Portfolio and its Objects', description: 'A Portfolio opens its Objects, and an Object opens the Portfolios it contributes to.' },
      ],
    },
    {
      key: 'sustainment',
      name: 'Use the tools',
      description: 'Try Notebook, Table, Calendar and Workload once each.',
      elements: [
        { title: 'Write a note in Notebook', description: 'Prose belongs in a Note.' },
        { title: 'Create a Table', description: 'Use a Table to organise and analyse data by any classification.' },
        { title: 'Check Calendar', description: 'See dated Elements and schedules by day. Open it from your profile.' },
        { title: 'Look at Workload', description: 'See how much work sits on each Worker.' },
      ],
    },
  ],
  vision: {
    name: 'Master the app',
    description: 'Everyone on the team moves between purpose (Portfolios) and execution (Elements) in Clayware.',
  },
  portfolios: [
    {
      name: 'Learn the basics',
      description: 'Understand the model and get the Space ready.',
      children: [
        { name: 'Understand how Clayware thinks', description: 'Be able to explain the three parts of a Space and Vision → Portfolio → Object → Element in your own words.', objectKeys: ['concepts'] },
        { name: 'Get the Space ready', description: 'Set up members, AI agents, notifications and appearance so the team can start.', objectKeys: ['space'] },
      ],
    },
    {
      name: 'Use it for real work',
      description: 'Put actual work into Clayware and tie it to intent.',
      children: [
        { name: 'Put daily execution on the board', description: 'Create your own Objects and Elements with assignees and due dates.', objectKeys: ['execution'] },
        { name: 'Connect intent and execution', description: 'Add Portfolios under the Vision and link Objects, so purpose and progress are one click apart.', objectKeys: ['strategy'] },
        { name: 'Put the tools to work', description: 'Bring Notebook, Table, Calendar and Workload into everyday work.', objectKeys: ['sustainment'] },
      ],
    },
  ],
};

const ko: StarterContent = {
  "domain": {
    "name": "시작하기",
    "identifier": "SETUP",
    "description": "Clayware의 설정과 사용법을 실제 Object와 Element로 확인하는 Domain입니다. 끝나면 삭제해도 됩니다."
  },
  "objects": [
    {
      "key": "concepts",
      "name": "먼저 읽기 — Clayware의 사고방식",
      "description": "Clayware이 조직의 활동을 어떻게 다루는지 알아봅니다.",
      "elements": [
        {
          "title": "Clay에게 일 맡기기",
          "description": "레일 맨 위의 Clay를 누르면 어느 화면에서든 Agent 채팅이 열립니다. Clay가 계획을 세워 일을 진행하고, 판단과 승인이 필요한 것만 사람에게 넘깁니다."
        },
        {
          "title": "Clay·Activity·Sustainment 알기",
          "description": "Space에는 세 가지가 있습니다. Clay에게는 말로 일을 부탁합니다. Activity는 이루고 싶은 것부터 실행까지의 일입니다. Sustainment는 경리·CRM처럼 회사마다 만드는 업무 앱으로, 레일의 Activity 아래에 놓입니다."
        },
        {
          "title": "Vision → Portfolio → Object → Element 계층 이해하기",
          "description": "Vision은 Space가 지향하는 모습, Portfolio는 그곳에 이르는 길, Object는 Element를 모아 두는 곳, Element는 실행의 단위입니다. 지금 보고 있는 이 행이 Element입니다."
        },
        {
          "title": "이 Element를 완료로 바꿔 보기",
          "description": "상태를 바꾸면 Object의 진행률에 반영됩니다."
        },
        {
          "title": "⌘K로 명령 팔레트 열기",
          "description": "검색과 화면 이동은 ⌘K에서 한 번에 할 수 있습니다."
        }
      ]
    },
    {
      "key": "space",
      "name": "Space 정비하기",
      "description": "팀이 함께 쓰기 위한 설정.",
      "elements": [
        {
          "title": "테마와 언어 고르기",
          "description": "설정에서 테마(Midnight 등)와 표시 언어를 바꿀 수 있습니다."
        },
        {
          "title": "멤버 초대하기",
          "description": "Space에 초대한 멤버는 Workspace 공개 Domain을 함께 볼 수 있습니다."
        },
        {
          "title": "AI 에이전트를 Worker로 추가하기",
          "description": "Worker는 사람과 AI 에이전트 두 종류입니다. AI 에이전트에게도 Element를 배정할 수 있습니다."
        },
        {
          "title": "알림 받는 방식 정하기",
          "description": "설정에서 어떤 일을 알림으로 받을지 고를 수 있습니다."
        }
      ]
    },
    {
      "key": "execution",
      "name": "Object와 Element 써 보기",
      "description": "일상의 행동을 보드에 올립니다.",
      "elements": [
        {
          "title": "우리 Domain 만들기",
          "description": "회사, 부서, 프로젝트 묶음 등 Object를 두는 곳마다 Domain을 만듭니다."
        },
        {
          "title": "Object를 만들고 Element 추가하기",
          "description": "Object는 Domain에 두고 Portfolio에 연결합니다. 중첩할 수는 없지만 여러 Portfolio에 넣을 수 있습니다."
        },
        {
          "title": "Element에 담당자·기한·우선순위 설정하기",
          "description": "담당자, 기한, 진행, 의존 관계는 Object와 Element에서 다룹니다."
        },
        {
          "title": "Property 정의하기",
          "description": "Object마다 고유한 항목(Property)을 정의하고 Element에 값을 담을 수 있습니다."
        },
        {
          "title": "보기 전환하기",
          "description": "같은 Element를 목록 외의 보기로도 볼 수 있습니다."
        }
      ]
    },
    {
      "key": "strategy",
      "name": "Portfolio와 연결하기",
      "description": "의도와 행동을 오갈 수 있게 합니다.",
      "elements": [
        {
          "title": "Vision 쓰기",
          "description": "Vision에 Space가 지향하는 모습을 쓰고, 그 아래에 그것을 이루는 길을 Portfolio로 둡니다. Portfolio는 중첩할 수 있습니다."
        },
        {
          "title": "Portfolio를 만들고 Object 연결하기",
          "description": "Portfolio는 목적, 전제, 의사결정, 성공 조건을 가집니다. 담당자나 진행률은 갖지 않고, 연결된 Object의 실행 상황을 참조합니다."
        },
        {
          "title": "측정 가능한 성공 조건 두기",
          "description": "Portfolio에 측정 가능한 조건을 두면 목표와 실적의 차이를 추적할 수 있습니다."
        },
        {
          "title": "Portfolio와 Object 오가기",
          "description": "Portfolio에서는 연결된 Object를, Object에서는 기여하는 Portfolio를 열 수 있습니다."
        }
      ]
    },
    {
      "key": "sustainment",
      "name": "업무 도구 쓰기",
      "description": "Notebook, Table, Calendar, Workload를 한 번씩 써 봅니다.",
      "elements": [
        {
          "title": "Notebook에 노트 쓰기",
          "description": "글은 Note에 남깁니다."
        },
        {
          "title": "Table 만들기",
          "description": "원하는 분류로 데이터를 정리하고 분석하려면 Table을 씁니다."
        },
        {
          "title": "Calendar에서 일정 확인하기",
          "description": "기한이 있는 Element와 일정을 날짜별로 봅니다. 프로필에서 엽니다."
        },
        {
          "title": "Workload에서 부하 보기",
          "description": "각 Worker에게 일이 얼마나 실려 있는지 확인합니다."
        }
      ]
    }
  ],
  "vision": {
    "name": "앱 사용법 마스터하기",
    "description": "팀 전원이 Clayware에서 목적(Portfolio)과 실행(Element)을 오갈 수 있다."
  },
  "portfolios": [
    {
      "name": "기본 익히기",
      "description": "사고방식을 이해하고 Space를 쓸 수 있는 상태로 만듭니다.",
      "children": [
        {
          "name": "Clayware의 사고방식 이해하기",
          "description": "Space의 세 가지와 Vision → Portfolio → Object → Element 계층을 자신의 말로 설명할 수 있게 됩니다.",
          "objectKeys": [
            "concepts"
          ]
        },
        {
          "name": "Space를 쓸 수 있는 상태로 만들기",
          "description": "멤버, AI 에이전트, 알림, 표시를 정비해 팀이 시작할 수 있게 합니다.",
          "objectKeys": [
            "space"
          ]
        }
      ]
    },
    {
      "name": "실무에서 활용하기",
      "description": "실제 업무를 Clayware에 올리고 의도와 연결합니다.",
      "children": [
        {
          "name": "일상의 실행을 보드에 올리기",
          "description": "우리 Object와 Element를 만들고 담당자와 기한을 둡니다.",
          "objectKeys": [
            "execution"
          ]
        },
        {
          "name": "의도와 실행 연결하기",
          "description": "Vision 아래에 Portfolio를 두고 Object를 연결해 목적과 실행 상황을 오갈 수 있게 합니다.",
          "objectKeys": [
            "strategy"
          ]
        },
        {
          "name": "업무 도구 활용하기",
          "description": "Notebook, Table, Calendar, Workload를 일상 업무에 녹입니다.",
          "objectKeys": [
            "sustainment"
          ]
        }
      ]
    }
  ]
};

const fr: StarterContent = {
  "domain": {
    "name": "Prise en main",
    "identifier": "SETUP",
    "description": "Un Domain pour découvrir la configuration et les concepts d’Clayware avec de vrais Objects et Elements. Supprimez-le une fois terminé."
  },
  "objects": [
    {
      "key": "concepts",
      "name": "Commencer ici — la logique d’Clayware",
      "description": "Comment Clayware modélise l’activité d’une organisation.",
      "elements": [
        {
          "title": "Confier un travail à Clay",
          "description": "Sélectionnez Clay en haut de la barre pour ouvrir le chat Agent depuis n’importe quel écran. Clay planifie et fait le travail, et ne renvoie aux personnes que les jugements et les approbations."
        },
        {
          "title": "Découvrir les trois parties : Clay, Activity, Sustainment",
          "description": "Un Space contient trois choses. On demande le travail à Clay avec des mots. Activity est le travail, de ce qu’il faut atteindre à son exécution. Sustainment regroupe les applications métier propres à votre entreprise, comme la comptabilité ou le CRM, affichées sous Activity dans la barre."
        },
        {
          "title": "Comprendre Vision → Portfolio → Object → Element",
          "description": "Une Vision est ce que le Space veut devenir, un Portfolio un chemin pour y arriver, un Object réunit les Elements d’un projet, un Element est une unité d’exécution. Cette ligne est un Element."
        },
        {
          "title": "Marquer cet Element comme terminé",
          "description": "Changer le statut met à jour la progression de l’Object."
        },
        {
          "title": "Ouvrir la palette de commandes avec ⌘K",
          "description": "La recherche et la navigation passent toutes deux par ⌘K."
        }
      ]
    },
    {
      "key": "space",
      "name": "Configurer votre Space",
      "description": "Les réglages pour démarrer en équipe.",
      "elements": [
        {
          "title": "Choisir un thème et une langue",
          "description": "Les réglages permettent de changer le thème (Midnight, entre autres) et la langue d’affichage."
        },
        {
          "title": "Inviter des membres",
          "description": "Les membres invités dans le Space voient avec vous ses Domains visibles par le Workspace."
        },
        {
          "title": "Ajouter un agent IA comme Worker",
          "description": "Un Worker est soit une personne, soit un agent IA. Des Elements peuvent aussi être assignés aux agents IA."
        },
        {
          "title": "Décider comment être notifié",
          "description": "Les réglages permettent de choisir quels événements vous parviennent en notification."
        }
      ]
    },
    {
      "key": "execution",
      "name": "Essayer les Objects et les Elements",
      "description": "Mettre le travail quotidien sur le tableau.",
      "elements": [
        {
          "title": "Créer votre propre Domain",
          "description": "Créez un Domain pour chaque endroit où ranger des Objects : entreprise, service, portefeuille de projets."
        },
        {
          "title": "Créer un Object et ajouter des Elements",
          "description": "Un Object se range dans un Domain et se relie à des Portfolios. Les Objects ne s’imbriquent pas, mais peuvent être dans plusieurs Portfolios."
        },
        {
          "title": "Définir responsable, échéance et priorité d’un Element",
          "description": "Responsables, échéances, progression et dépendances relèvent des Objects et des Elements."
        },
        {
          "title": "Définir une Property",
          "description": "Chaque Object peut définir ses propres champs (Properties), dont les Elements portent les valeurs."
        },
        {
          "title": "Changer de vue",
          "description": "Les mêmes Elements peuvent s’afficher autrement qu’en liste."
        }
      ]
    },
    {
      "key": "strategy",
      "name": "Relier à un Portfolio",
      "description": "Passer de l’intention à l’action, et inversement.",
      "elements": [
        {
          "title": "Rédiger la Vision",
          "description": "La Vision dit ce que vise le Space. Dessous, ajoutez les Portfolios qui y mènent ; les Portfolios peuvent s’imbriquer."
        },
        {
          "title": "Créer un Portfolio et y relier des Objects",
          "description": "Un Portfolio porte l’objectif, les hypothèses, les décisions et les conditions de réussite. Elle n’a ni responsable ni progression propres : elle les lit dans les Objects reliés."
        },
        {
          "title": "Fixer une condition de réussite mesurable",
          "description": "Une condition mesurable sur un Portfolio permet de suivre l’écart entre cible et réel."
        },
        {
          "title": "Naviguer entre un Portfolio et ses Objects",
          "description": "Un Portfolio ouvre ses Objects, et un Object ouvre les Portfolios auxquels il contribue."
        }
      ]
    },
    {
      "key": "sustainment",
      "name": "Utiliser les outils",
      "description": "Essayer une fois Notebook, Table, Calendar et Workload.",
      "elements": [
        {
          "title": "Écrire une note dans Notebook",
          "description": "Le texte se conserve dans une Note."
        },
        {
          "title": "Créer une Table",
          "description": "Utilisez une Table pour organiser et analyser des données selon n’importe quel classement."
        },
        {
          "title": "Consulter Calendar",
          "description": "Voyez par jour les Elements datés et les plannings. Ouvrez-le depuis votre profil."
        },
        {
          "title": "Regarder Workload",
          "description": "Voyez la charge de travail de chaque Worker."
        }
      ]
    }
  ],
  "vision": {
    "name": "Maîtriser l’application",
    "description": "Toute l’équipe passe du but (Portfolio) à l’exécution (Element) dans Clayware."
  },
  "portfolios": [
    {
      "name": "Apprendre les bases",
      "description": "Comprendre le modèle et préparer le Space.",
      "children": [
        {
          "name": "Comprendre la logique d’Clayware",
          "description": "Savoir expliquer avec ses propres mots les trois parties d’un Space et Vision → Portfolio → Object → Element.",
          "objectKeys": [
            "concepts"
          ]
        },
        {
          "name": "Préparer le Space",
          "description": "Configurer membres, agents IA, notifications et apparence pour que l’équipe puisse démarrer.",
          "objectKeys": [
            "space"
          ]
        }
      ]
    },
    {
      "name": "L’utiliser pour le vrai travail",
      "description": "Mettre le travail réel dans Clayware et le relier à l’intention.",
      "children": [
        {
          "name": "Mettre l’exécution quotidienne sur le tableau",
          "description": "Créer vos propres Objects et Elements, avec responsables et échéances.",
          "objectKeys": [
            "execution"
          ]
        },
        {
          "name": "Relier intention et exécution",
          "description": "Ajouter des Portfolios sous la Vision et y relier des Objects, pour passer de l’objectif à l’avancement en un clic.",
          "objectKeys": [
            "strategy"
          ]
        },
        {
          "name": "Tirer parti des outils",
          "description": "Intégrer Notebook, Table, Calendar et Workload au travail de tous les jours.",
          "objectKeys": [
            "sustainment"
          ]
        }
      ]
    }
  ]
};

const es: StarterContent = {
  "domain": {
    "name": "Primeros pasos",
    "identifier": "SETUP",
    "description": "Un Domain para probar la configuración y los conceptos de Clayware con Objects y Elements reales. Elimínalo cuando termines."
  },
  "objects": [
    {
      "key": "concepts",
      "name": "Empieza aquí — cómo piensa Clayware",
      "description": "Cómo modela Clayware la actividad de una organización.",
      "elements": [
        {
          "title": "Pedirle un trabajo a Clay",
          "description": "Selecciona Clay en la parte superior de la barra para abrir el chat de Agent desde cualquier pantalla. Clay planifica y hace el trabajo, y solo pasa a las personas las decisiones y aprobaciones."
        },
        {
          "title": "Conocer las tres partes: Clay, Activity, Sustainment",
          "description": "Un Space contiene tres cosas. A Clay se le pide el trabajo con palabras. Activity es el trabajo, desde lo que se quiere lograr hasta su ejecución. Sustainment reúne las aplicaciones de negocio propias de tu empresa, como Contabilidad o CRM, que aparecen bajo Activity en la barra."
        },
        {
          "title": "Entender Vision → Portfolio → Object → Element",
          "description": "Una Vision es lo que el Space quiere llegar a ser, un Portfolio un camino para llegar, un Object reúne los Elements de un proyecto y un Element es una unidad de ejecución. Esta fila es un Element."
        },
        {
          "title": "Marcar este Element como hecho",
          "description": "Cambiar el estado actualiza el progreso del Object."
        },
        {
          "title": "Abrir la paleta de comandos con ⌘K",
          "description": "La búsqueda y la navegación están en ⌘K."
        }
      ]
    },
    {
      "key": "space",
      "name": "Configura tu Space",
      "description": "Ajustes para empezar en equipo.",
      "elements": [
        {
          "title": "Elegir tema e idioma",
          "description": "En los ajustes puedes cambiar el tema (Midnight y otros) y el idioma."
        },
        {
          "title": "Invitar miembros",
          "description": "Los miembros que invites al Space ven contigo sus Domains visibles para el Workspace."
        },
        {
          "title": "Añadir un agente de IA como Worker",
          "description": "Un Worker es una persona o un agente de IA. También se pueden asignar Elements a agentes de IA."
        },
        {
          "title": "Decidir cómo recibir notificaciones",
          "description": "En los ajustes puedes elegir qué eventos te llegan como notificación."
        }
      ]
    },
    {
      "key": "execution",
      "name": "Prueba los Objects y los Elements",
      "description": "Lleva el trabajo diario al tablero.",
      "elements": [
        {
          "title": "Crear tu propio Domain",
          "description": "Crea un Domain por cada lugar donde guardar Objects: empresa, departamento, cartera de proyectos."
        },
        {
          "title": "Crear un Object y añadir Elements",
          "description": "Un Object se guarda en un Domain y se enlaza a Portfolios. Los Objects no se anidan, pero pueden estar en varios Portfolios."
        },
        {
          "title": "Definir responsable, fecha límite y prioridad en un Element",
          "description": "Responsables, fechas límite, progreso y dependencias pertenecen a los Objects y los Elements."
        },
        {
          "title": "Definir una Property",
          "description": "Cada Object puede definir sus propios campos (Properties), y los Elements guardan los valores."
        },
        {
          "title": "Cambiar la vista",
          "description": "Los mismos Elements pueden mostrarse en vistas distintas de la lista."
        }
      ]
    },
    {
      "key": "strategy",
      "name": "Conecta con un Portfolio",
      "description": "Moverse entre la intención y la acción.",
      "elements": [
        {
          "title": "Escribir la Vision",
          "description": "La Vision dice a qué aspira el Space. Debajo, añade los Portfolios que lo logran; los Portfolios se pueden anidar."
        },
        {
          "title": "Crear un Portfolio y vincular Objects",
          "description": "Un Portfolio contiene propósito, supuestos, decisiones y condiciones de éxito. No tiene responsable ni progreso propios: los lee de sus Objects vinculados."
        },
        {
          "title": "Fijar una condición de éxito medible",
          "description": "Una condición medible en un Portfolio permite seguir la diferencia entre objetivo y real."
        },
        {
          "title": "Moverse entre un Portfolio y sus Objects",
          "description": "Un Portfolio abre sus Objects, y un Object abre los Portfolios a los que contribuye."
        }
      ]
    },
    {
      "key": "sustainment",
      "name": "Usa las herramientas",
      "description": "Prueba una vez Notebook, Table, Calendar y Workload.",
      "elements": [
        {
          "title": "Escribir una nota en Notebook",
          "description": "El texto se guarda en una Note."
        },
        {
          "title": "Crear una Table",
          "description": "Usa una Table para organizar y analizar datos con cualquier clasificación."
        },
        {
          "title": "Consultar Calendar",
          "description": "Consulta por día los Elements con fecha y las agendas. Ábrelo desde tu perfil."
        },
        {
          "title": "Mirar Workload",
          "description": "Consulta cuánto trabajo tiene cada Worker."
        }
      ]
    }
  ],
  "vision": {
    "name": "Dominar la aplicación",
    "description": "Todo el equipo se mueve entre el propósito (Portfolio) y la ejecución (Element) en Clayware."
  },
  "portfolios": [
    {
      "name": "Aprender lo básico",
      "description": "Entender el modelo y dejar listo el Space.",
      "children": [
        {
          "name": "Entender cómo piensa Clayware",
          "description": "Poder explicar con tus palabras las tres partes de un Space y Vision → Portfolio → Object → Element.",
          "objectKeys": [
            "concepts"
          ]
        },
        {
          "name": "Dejar listo el Space",
          "description": "Configurar miembros, agentes de IA, notificaciones y apariencia para que el equipo pueda empezar.",
          "objectKeys": [
            "space"
          ]
        }
      ]
    },
    {
      "name": "Usarla en el trabajo real",
      "description": "Llevar el trabajo real a Clayware y unirlo a la intención.",
      "children": [
        {
          "name": "Llevar la ejecución diaria al tablero",
          "description": "Crear vuestros propios Objects y Elements con responsables y fechas límite.",
          "objectKeys": [
            "execution"
          ]
        },
        {
          "name": "Conectar intención y ejecución",
          "description": "Añadir Portfolios bajo la Vision y vincular Objects, para pasar del propósito al avance con un clic.",
          "objectKeys": [
            "strategy"
          ]
        },
        {
          "name": "Aprovechar las herramientas",
          "description": "Incorporar Notebook, Table, Calendar y Workload al trabajo diario.",
          "objectKeys": [
            "sustainment"
          ]
        }
      ]
    }
  ]
};

const CONTENT: Record<Locale, StarterContent> = { en, ja, ko, fr, es };

/** Starter content in the viewer's language. */
export function starterContent(locale: Locale): StarterContent {
  return CONTENT[locale];
}
