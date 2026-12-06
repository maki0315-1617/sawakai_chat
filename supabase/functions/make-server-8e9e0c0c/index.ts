import { Hono } from "npm:hono";
import { cors } from "npm:hono/cors";
import { logger } from "npm:hono/logger";
import { createClient } from "jsr:@supabase/supabase-js@2.49.8";
import * as kv from "./kv_store.tsx";

const app = new Hono();
const root = "/make-server-8e9e0c0c";
const defaultInviteCode = Deno.env.get("SAWAKAI_INVITE_CODE") || "ochakai";
const defaultGroupId = "weekend-meal";
const groupsKey = "sawakai:groups";
const mediaBucket = "sawakai-media";
const maxMediaVideoSize = 50 * 1024 * 1024;
const mediaAllowedMimeTypes = [
  "image/webp",
  "image/jpeg",
  "image/png",
  "video/mp4",
  "video/webm",
];
const dayMs = 24 * 60 * 60 * 1000;
const messageRetentionMs = 90 * dayMs;
const shortRetentionMs = 30 * dayMs;
const messageLimit = 500;
const retentionCleanupKey = "sawakai:retention:last-cleanup";

type Session = {
  name: string;
  expiresAt: number;
  groupIds?: string[];
  readAt?: Record<string, string>;
};
type Group = {
  id: string;
  name: string;
  inviteCode: string;
  createdAt: string;
  adminNames?: string[];
  createdBy?: string;
  createdViaCreateFlow?: boolean;
  image?: {
    path: string;
    signedUrl?: string;
    signedUntil?: string;
  };
};
type Message = {
  id: string;
  sender: string;
  text: string;
  createdAt: string;
  avatar: "mint" | "peach" | "sand";
  kind?: "message" | "system";
  groupName?: string;
  attachment?: {
    path: string;
    kind: "image" | "video";
    mimeType: string;
    size: number;
    fileName: string;
    signedUrl?: string;
    signedUntil?: string;
  };
};
type Member = {
  name: string;
  joinedAt: string;
  lastSeenAt: string;
  avatar: Message["avatar"];
  participation?: "participating" | "not_participating";
  callStatus?: "available" | "busy" | "offline" | "unknown";
  avatarImage?: {
    path: string;
    signedUrl?: string;
    signedUntil?: string;
  };
};
type Analytics = {
  counts: Record<string, number>;
  updatedAt: string;
};
type PushDevice = {
  name: string;
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  preview: boolean;
  quietHours: boolean;
  appBadge: boolean;
  updatedAt: string;
};
type VapidKeys = {
  publicKey: string;
  privateKey: string;
};

type BrainQuestion = {
  id: string
  category:
    | "ことば"
    | "計算"
    | "注意"
    | "暮らし"
    | "図形"
    | "歴史"
    | "間違い探し"
    | "一般常識"
    | "防災"
    | "健康"
    | "医療"
    | "防犯"
    | "交通"
    | "漢字"
    | "季節"
  prompt: string
  choices: string[]
  correctIndex: number
  explanation: string
}
type BrainDifficulty = "easy" | "normal" | "challenge"
type BrainResponse = {
  name: string
  answers: number[]
  score: number
  submittedAt: string
}
type BrainRound = {
  id: string
  schemaVersion?: number
  mode: "group" | "practice"
  difficulty: BrainDifficulty
  createdAt: string
  createdBy: string
  status: "active" | "finished"
  questions: BrainQuestion[]
  responses: Record<string, BrainResponse>
}

type GroupActivityKind = "shiritori" | "association" | "memory"
type GroupActivityEntry = {
  name: string
  text: string
  createdAt: string
}
type GroupActivity = {
  id: string
  kind: GroupActivityKind
  participants: string[]
  turnIndex: number
  status: "active" | "finished"
  createdAt: string
  createdBy: string
  prompt: string
  entries: GroupActivityEntry[]
  closeReason?: "admin-away"
}

type PuzzleSession = {
  id: string;
  kind: "nine-puzzle";
  participants: string[];
  turnIndex: number;
  status: "active" | "finished";
  createdAt: string;
  createdBy: string;
  prompt: string;
  entries: [];
  board: number[];
  moves: number;
  closeReason?: "admin-away";
};

type ProverbQuestion = {
  id: string;
  pieces: string[];
  hint: string;
};

type ProverbPuzzleSession = {
  id: string;
  kind: "proverb-puzzle";
  participants: string[];
  turnIndex: number;
  status: "active" | "finished";
  createdAt: string;
  createdBy: string;
  prompt: string;
  entries: [];
  questions: ProverbQuestion[];
  questionIndex: number;
  wordBoard: string[];
  solvedCount: number;
  moves: number;
  nextQuestionAt?: string;
  pendingQuestionIndex?: number;
  pendingTurnIndex?: number;
  closeReason?: "admin-away";
};

type MemoryCard = { id: string; label: string };
type MemoryMatchSession = {
  id: string;
  kind: "memory-match";
  participants: string[];
  turnIndex: number;
  status: "active" | "finished";
  createdAt: string;
  createdBy: string;
  prompt: string;
  entries: [];
  cards: MemoryCard[];
  revealedIds: string[];
  matchedIds: string[];
  lastMismatchIds: string[];
  lastMismatchAt?: string;
  nextTurnAt?: string;
  pendingTurnIndex?: number;
  matchesByName: Record<string, number>;
  attempts: number;
  closeReason?: "admin-away";
};

type PicturePuzzleSession = {
  id: string;
  kind: "picture-puzzle";
  participants: string[];
  turnIndex: number;
  status: "active" | "finished";
  createdAt: string;
  createdBy: string;
  prompt: string;
  entries: [];
  photoIndex: number;
  board: number[];
  scores: Record<string, number>;
  hints?: Record<string, number>;
  closeReason?: "admin-away";
};

type AppSession = {
  name: string;
  expiresAt: number;
  groupIds?: string[];
};

type AppGroup = {
  id: string;
  adminNames?: string[];
  createdBy?: string;
};

type PuzzlePushDevice = {
  name: string;
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
  preview: boolean;
  quietHours: boolean;
  appBadge: boolean;
};

type PuzzleVapidKeys = {
  publicKey: string;
  privateKey: string;
};


function puzzleDataKey(groupId: string) {
  return `sawakai:group:${groupId}:nine-puzzles`;
}

function proverbPuzzleDataKey(groupId: string) {
  return `sawakai:group:${groupId}:proverb-puzzles`;
}

function memoryMatchDataKey(groupId: string) {
  return `sawakai:group:${groupId}:memory-matches`;
}

function picturePuzzleDataKey(groupId: string) {
  return `sawakai:group:${groupId}:picture-puzzles`;
}

function memberDataKey(groupId: string) {
  return groupId === defaultGroupId
    ? "sawakai:members"
    : `sawakai:group:${groupId}:members`;
}

async function puzzleSession(token?: string): Promise<AppSession | null> {
  if (!token) return null;
  const session = (await kv.get(`sawakai:session:${token}`)) as
    | AppSession
    | undefined;
  return session && session.expiresAt >= Date.now() ? session : null;
}

function sessionCanAccessGroup(session: AppSession, groupId: string) {
  const groupIds = session.groupIds?.length
    ? session.groupIds
    : [defaultGroupId];
  return groupIds.includes(groupId);
}

async function puzzleRequestContext(c: {
  req: { header: (name: string) => string | undefined };
}) {
  const session = await puzzleSession(c.req.header("X-Session-Token"));
  if (!session) {
    return { error: "もう一度参加してください。", status: 401 as const };
  }
  const groupId = c.req.header("X-Group-Id") || defaultGroupId;
  if (!sessionCanAccessGroup(session, groupId)) {
    return {
      error: "このグループには参加していません。",
      status: 403 as const,
    };
  }
  return { session, groupId };
}

async function puzzleIsAdmin(groupId: string, name: string) {
  const groups =
    ((await kv.get("sawakai:groups")) as AppGroup[] | undefined) ?? [];
  const group = groups.find((item) => item.id === groupId);
  return Boolean(
    group &&
      (group.adminNames?.includes(name) || group.createdBy === name),
  );
}

async function getPuzzleSessions(groupId: string): Promise<PuzzleSession[]> {
  return (
    ((await kv.get(puzzleDataKey(groupId))) as PuzzleSession[] | undefined) ??
    []
  );
}

async function getProverbPuzzleSessions(
  groupId: string,
): Promise<ProverbPuzzleSession[]> {
  return (
    ((await kv.get(proverbPuzzleDataKey(groupId))) as
      | ProverbPuzzleSession[]
      | undefined) ?? []
  );
}

async function getMemoryMatchSessions(
  groupId: string,
): Promise<MemoryMatchSession[]> {
  return (
    ((await kv.get(memoryMatchDataKey(groupId))) as
      | MemoryMatchSession[]
      | undefined) ?? []
  );
}

async function getPicturePuzzleSessions(
  groupId: string,
): Promise<PicturePuzzleSession[]> {
  return (
    ((await kv.get(picturePuzzleDataKey(groupId))) as
      | PicturePuzzleSession[]
      | undefined) ?? []
  );
}

async function sendPuzzleInvitations(
  groupId: string,
  sender: string,
  recipientNames: Set<string>,
  game: "nine" | "proverb" | "memory-match" | "picture-puzzle" = "nine",
) {
  const deviceKey = `sawakai:group:${groupId}:push-devices`;
  const devices =
    ((await kv.get(deviceKey)) as PuzzlePushDevice[] | undefined) ?? [];
  const hourInJapan = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Tokyo",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
  const targets = devices.filter(
    (device) =>
      device.name !== sender &&
      recipientNames.has(device.name) &&
      (!device.quietHours || (hourInJapan >= 8 && hourInJapan < 20)),
  );
  if (!targets.length) return 0;
  const webPushModule = await import("npm:web-push@3.6.7");
  const webPush = webPushModule.default ?? webPushModule;
  const vapidKey = "sawakai:vapid-keys";
  let vapidKeys = (await kv.get(vapidKey)) as PuzzleVapidKeys | undefined;
  if (!vapidKeys?.publicKey || !vapidKeys.privateKey) {
    vapidKeys = webPush.generateVAPIDKeys() as PuzzleVapidKeys;
    await kv.set(vapidKey, vapidKeys);
  }
  webPush.setVapidDetails(
    "mailto:notifications@ron-ai-systems.com",
    vapidKeys.publicKey,
    vapidKeys.privateKey,
  );
  const expired = new Set<string>();
  const notifiedNames = new Set<string>();
  await Promise.all(
    targets.map(async (device) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: device.endpoint,
            expirationTime: device.expirationTime,
            keys: device.keys,
          },
          JSON.stringify({
            title:
              game === "picture-puzzle"
                ? "絵合わせのお誘い"
                : game === "proverb"
                ? "ことわざ並べ替えのお誘い"
                : game === "memory-match"
                  ? "みんなで神経衰弱のお誘い"
                : "みんなで9マスのお誘い",
            body: device.preview
              ? game === "picture-puzzle"
                ? `${sender}さんから絵合わせのお誘いです。同じ写真の完成タイムを競いましょう。`
                : game === "proverb"
                ? `${sender}さんからことわざ並べ替えのお誘いです。みんなで語句を正しい順番に並べましょう。`
                : game === "memory-match"
                  ? `${sender}さんから神経衰弱のお誘いです。みんなで同じカードを見つけましょう。`
                : `${sender}さんから9マスパズルのお誘いです。みんなで1から9まで並べましょう。`
              : "みんなの遊びへのお誘いが届きました。",
            tag: `${game}-${game === "picture-puzzle" ? "" : "puzzle-"}${groupId}`,
            url: "./",
            appBadge: device.appBadge,
          }),
        );
        notifiedNames.add(device.name);
      } catch (reason) {
        const statusCode =
          typeof reason === "object" &&
          reason !== null &&
          "statusCode" in reason
            ? Number(reason.statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expired.add(device.endpoint);
        } else {
          console.warn("Puzzle-game invitation could not be delivered");
        }
      }
    }),
  );
  if (expired.size) {
    await kv.set(
      deviceKey,
      devices.filter((device) => !expired.has(device.endpoint)),
    );
  }
  return notifiedNames.size;
}

function shuffledPuzzleBoard() {
  const target = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  let board = [...target];
  while (board.every((value, index) => value === target[index])) {
    board = [...target];
    for (let index = board.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1));
      [board[index], board[swapIndex]] = [board[swapIndex], board[index]];
    }
  }
  return board;
}

function shuffledPicturePuzzleBoard() {
  const board = [...Array.from({ length: 15 }, (_, index) => index), -1];
  let emptyIndex = 15;
  let previousEmptyIndex = -1;

  for (let move = 0; move < 120; move += 1) {
    const emptyRow = Math.floor(emptyIndex / 4);
    const emptyColumn = emptyIndex % 4;
    const neighbors = board
      .map((_, index) => index)
      .filter((index) => {
        if (index === previousEmptyIndex || board[index] === -1) return false;
        const rowDistance = Math.abs(Math.floor(index / 4) - emptyRow);
        const columnDistance = Math.abs((index % 4) - emptyColumn);
        return rowDistance + columnDistance === 1;
      });
    const nextIndex = neighbors[Math.floor(Math.random() * neighbors.length)];
    board[emptyIndex] = board[nextIndex];
    board[nextIndex] = -1;
    previousEmptyIndex = emptyIndex;
    emptyIndex = nextIndex;
  }

  if (
    board.every((tile, index) =>
      index === board.length - 1 ? tile === -1 : tile === index,
    )
  ) {
    board[15] = board[14];
    board[14] = -1;
  }

  return board;
}

function puzzleComplete(board: number[]) {
  return (
    board.length === 9 &&
    board.every((value, index) => value === index + 1)
  );
}

const proverbQuestionBank: ProverbQuestion[] = [
  { id: "monkey", pieces: ["猿も", "木から", "落ちる"], hint: "得意な人でも失敗することがあります" },
  { id: "stone", pieces: ["石の上にも", "三年"], hint: "辛抱強く続けることが大切です" },
  { id: "hurry", pieces: ["急がば", "回れ"], hint: "急ぐときほど確実な方法を選びます" },
  { id: "seven", pieces: ["七転び", "八起き"], hint: "何度失敗しても立ち上がります" },
  { id: "dust", pieces: ["塵も", "積もれば", "山となる"], hint: "小さなものも積み重なると大きくなります" },
  { id: "smile", pieces: ["笑う門には", "福来る"], hint: "明るいところには幸せが訪れます" },
  { id: "dumpling", pieces: ["花より", "団子"], hint: "見た目より実際の役立ちを選びます" },
  { id: "good", pieces: ["善は", "急げ"], hint: "良いことはすぐに始めます" },
  { id: "seeing", pieces: ["百聞は", "一見に", "如かず"], hint: "聞くより実際に見る方がよく分かります" },
  { id: "rabbits", pieces: ["二兎を追う者は", "一兎をも", "得ず"], hint: "欲張ると何も得られないことがあります" },
  { id: "cane", pieces: ["転ばぬ先の", "杖"], hint: "失敗する前に準備します" },
  { id: "prepare", pieces: ["備えあれば", "憂いなし"], hint: "準備があれば心配が減ります" },
  { id: "failure", pieces: ["失敗は", "成功の", "もと"], hint: "失敗から学ぶと成功につながります" },
  { id: "worry", pieces: ["案ずるより", "産むが", "易し"], hint: "やってみると意外に簡単なことがあります" },
  { id: "frog", pieces: ["井の中の蛙", "大海を", "知らず"], hint: "狭い世界だけでは広さに気づけません" },
  { id: "hawk", pieces: ["能ある鷹は", "爪を", "隠す"], hint: "実力のある人はむやみに自慢しません" },
  { id: "time", pieces: ["時は", "金なり"], hint: "時間は大切なものです" },
  { id: "mouth", pieces: ["口は", "災いの", "元"], hint: "不用意な発言には気をつけます" },
  { id: "rain", pieces: ["雨降って", "地固まる"], hint: "もめ事の後に関係が強くなることがあります" },
  { id: "early", pieces: ["早起きは", "三文の", "徳"], hint: "早起きには良いことがあります" },
  { id: "kindness", pieces: ["情けは", "人のためならず"], hint: "親切は巡って自分にも返ってきます" },
  { id: "friends", pieces: ["類は", "友を", "呼ぶ"], hint: "似た者同士は集まりやすいものです" },
  { id: "fortune", pieces: ["果報は", "寝て", "待て"], hint: "焦らず良い知らせを待ちます" },
  { id: "practice", pieces: ["習うより", "慣れよ"], hint: "説明だけでなく実際に経験します" },
];

function shuffledItems<T>(items: T[]) {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [next[index], next[swapIndex]] = [next[swapIndex], next[index]];
  }
  return next;
}

function shuffledProverbBoard(question: ProverbQuestion) {
  let board = shuffledItems(question.pieces);
  while (
    board.length > 1 &&
    board.every((piece, index) => piece === question.pieces[index])
  ) {
    board = shuffledItems(question.pieces);
  }
  return board;
}

function proverbComplete(board: string[], question: ProverbQuestion) {
  return (
    board.length === question.pieces.length &&
    board.every((piece, index) => piece === question.pieces[index])
  );
}

const memoryCardLabels = [
  "桜",
  "富士山",
  "お茶",
  "団子",
  "金魚",
  "扇子",
  "紅葉",
  "雪だるま",
  "招き猫",
];

function createMemoryCards(): MemoryCard[] {
  return shuffledItems(
    memoryCardLabels.flatMap((label, pairIndex) => [
      { id: `${pairIndex}-a-${crypto.randomUUID()}`, label },
      { id: `${pairIndex}-b-${crypto.randomUUID()}`, label },
    ]),
  );
}

const allowedAnalyticsEvents = new Set([
  "suggestion_selected",
  "free_input_opened",
  "confirmation_cancelled",
  "message_sent",
  "send_undone",
  "read_aloud",
  "draft_read_aloud",
  "reply_mode_ai",
  "reply_mode_voice",
  "reply_mode_write",
  "text_small",
  "text_normal",
  "text_large",
  "notifications_enabled",
  "ai_retry",
  "media_sent",
  "brain_started",
  "brain_completed",
]);

const brainQuestionBank: Record<BrainDifficulty, BrainQuestion[]> = {
  easy: [
    {
      id: "easy-order",
      category: "暮らし",
      prompt: "植物の変化を早い順に並べたものはどれですか？",
      choices: ["つぼみ→花→実", "花→つぼみ→実", "実→花→つぼみ"],
      correctIndex: 0,
      explanation: "多くの植物は、つぼみから花が咲き、その後に実ができます。",
    },
    {
      id: "easy-attention",
      category: "注意",
      prompt: "数字の「2」はいくつありますか？ 2・5・2・8・2・9・2",
      choices: ["3つ", "4つ", "5つ"],
      correctIndex: 1,
      explanation: "左から数えると「2」は4つあります。",
    },
    {
      id: "easy-opposite",
      category: "ことば",
      prompt: "「増える」と反対の意味に近い言葉はどれですか？",
      choices: ["減る", "集まる", "続く"],
      correctIndex: 0,
      explanation: "増えるの反対は減るです。",
    },
    {
      id: "easy-time",
      category: "暮らし",
      prompt: "午前9時20分から40分後は何時ですか？",
      choices: ["午前9時50分", "午前10時", "午前10時20分"],
      correctIndex: 1,
      explanation: "9時20分に40分を足すと10時です。",
    },
  ],
  normal: [
    {
      id: "normal-sequence",
      category: "注意",
      prompt: "4・7・10・13と続きます。次の数字はどれですか？",
      choices: ["15", "16", "17"],
      correctIndex: 1,
      explanation: "3ずつ増えているので、13の次は16です。",
    },
    {
      id: "normal-proverb",
      category: "ことば",
      prompt: "「石の上にも三年」に近い意味はどれですか？",
      choices: [
        "続けると成果につながる",
        "急いだ方がよい",
        "場所を変えた方がよい",
      ],
      correctIndex: 0,
      explanation: "辛抱強く続ければ成果につながる、という意味です。",
    },
    {
      id: "normal-shopping",
      category: "暮らし",
      prompt: "120円の品を3個買い、500円を出しました。おつりはいくらですか？",
      choices: ["120円", "140円", "160円"],
      correctIndex: 1,
      explanation: "120円×3個は360円なので、おつりは140円です。",
    },
    {
      id: "normal-word",
      category: "ことば",
      prompt: "仲間が違うものはどれですか？",
      choices: ["新聞", "雑誌", "冷蔵庫"],
      correctIndex: 2,
      explanation: "新聞と雑誌は読むものですが、冷蔵庫は家電です。",
    },
    {
      id: "normal-history-edo",
      category: "歴史",
      prompt: "江戸幕府を開いた人物は誰ですか？",
      choices: ["徳川家康", "豊臣秀吉", "織田信長"],
      correctIndex: 0,
      explanation: "徳川家康が江戸幕府を開きました。",
    },
    {
      id: "normal-history-era",
      category: "歴史",
      prompt: "江戸時代の次に始まった時代はどれですか？",
      choices: ["明治時代", "室町時代", "平安時代"],
      correctIndex: 0,
      explanation: "江戸時代の次は明治時代です。",
    },
    {
      id: "normal-history-kamakura",
      category: "歴史",
      prompt: "鎌倉幕府を開いた人物は誰ですか？",
      choices: ["源頼朝", "足利尊氏", "徳川家康"],
      correctIndex: 0,
      explanation: "源頼朝が鎌倉幕府を開きました。",
    },
    {
      id: "normal-history-kinkaku",
      category: "歴史",
      prompt: "金閣を建てたことで知られる人物は誰ですか？",
      choices: ["足利義満", "足利尊氏", "聖徳太子"],
      correctIndex: 0,
      explanation: "室町幕府3代将軍の足利義満が金閣を建てました。",
    },
    {
      id: "normal-history-meiji",
      category: "歴史",
      prompt: "明治時代に行われたものはどれですか？",
      choices: ["廃藩置県", "参勤交代", "大化の改新"],
      correctIndex: 0,
      explanation: "廃藩置県は明治時代に行われました。",
    },
    {
      id: "added-history-himiko",
      category: "歴史",
      prompt: "魏志倭人伝に登場する倭の女王は誰ですか？",
      choices: ["卑弥呼", "紫式部", "北条政子"],
      correctIndex: 0,
      explanation: "魏志倭人伝には、倭の女王として卑弥呼が記されています。",
    },
    {
      id: "added-history-nara",
      category: "歴史",
      prompt: "奈良時代の都として知られる場所はどこですか？",
      choices: ["平城京", "平安京", "江戸"],
      correctIndex: 0,
      explanation: "奈良時代の都は平城京でした。",
    },
    {
      id: "added-history-osaka-castle",
      category: "歴史",
      prompt: "大阪城を築いたことで知られる戦国武将は誰ですか？",
      choices: ["豊臣秀吉", "源頼朝", "西郷隆盛"],
      correctIndex: 0,
      explanation: "豊臣秀吉は大坂城を築いたことで知られています。",
    },
    {
      id: "added-history-takauji",
      category: "歴史",
      prompt: "室町幕府を開いた人物は誰ですか？",
      choices: ["足利尊氏", "徳川家康", "平清盛"],
      correctIndex: 0,
      explanation: "足利尊氏が室町幕府を開きました。",
    },
    {
      id: "added-history-yoshimune",
      category: "歴史",
      prompt: "享保の改革を行った江戸幕府の将軍は誰ですか？",
      choices: ["徳川吉宗", "徳川慶喜", "徳川家光"],
      correctIndex: 0,
      explanation: "江戸幕府8代将軍の徳川吉宗が享保の改革を行いました。",
    },
    {
      id: "normal-difference",
      category: "間違い探し",
      prompt: "見本「春・夏・秋・冬」と一文字違うのはどれですか？",
      choices: ["春・夏・秋・冬", "春・夏・秌・冬", "春・夏・秋・冬"],
      correctIndex: 1,
      explanation: "2番だけ「秋」が「秌」になっています。",
    },
  ],
  challenge: [
    {
      id: "challenge-sequence",
      category: "注意",
      prompt: "1・2・4・7・11と続きます。次の数字はどれですか？",
      choices: ["15", "16", "17"],
      correctIndex: 1,
      explanation:
        "足す数が1、2、3、4と増えるため、次は5を足して16です。",
    },
    {
      id: "challenge-memory",
      category: "注意",
      prompt: "青・赤・黄・青・緑・赤。2回出てきた色の組み合わせはどれですか？",
      choices: ["青と赤", "赤と黄", "青と緑"],
      correctIndex: 0,
      explanation: "青と赤がそれぞれ2回ずつ出てきます。",
    },
    {
      id: "challenge-time",
      category: "暮らし",
      prompt: "午前9時45分から午前11時20分までは何時間何分ですか？",
      choices: ["1時間25分", "1時間35分", "1時間45分"],
      correctIndex: 1,
      explanation: "9時45分から10時45分で1時間、さらに35分です。",
    },
    {
      id: "challenge-shopping",
      category: "計算",
      prompt: "680円と240円の品を買い、1000円を出しました。おつりはいくらですか？",
      choices: ["60円", "80円", "120円"],
      correctIndex: 1,
      explanation: "合計は920円なので、おつりは80円です。",
    },
    {
      id: "challenge-history-order",
      category: "歴史",
      prompt: "古い順に正しく並んでいるものはどれですか？",
      choices: [
        "平安時代→鎌倉時代→室町時代",
        "鎌倉時代→平安時代→室町時代",
        "室町時代→鎌倉時代→平安時代",
      ],
      correctIndex: 0,
      explanation: "平安時代、鎌倉時代、室町時代の順です。",
    },
    {
      id: "challenge-history-restoration",
      category: "歴史",
      prompt: "大政奉還を行った江戸幕府最後の将軍は誰ですか？",
      choices: ["徳川慶喜", "徳川家光", "徳川吉宗"],
      correctIndex: 0,
      explanation: "第15代将軍の徳川慶喜が大政奉還を行いました。",
    },
    {
      id: "challenge-difference",
      category: "間違い探し",
      prompt: "見本「東京・京都・大阪・神戸」と一文字違うのはどれですか？",
      choices: [
        "東京・京都・大阪・神戸",
        "東京・京都・大坂・神戸",
        "東京・京都・大阪・神戸",
      ],
      correctIndex: 1,
      explanation: "2番だけ「大阪」が「大坂」になっています。",
    },
    {
      id: "challenge-history-period",
      category: "歴史",
      prompt: "江戸、明治、大正、昭和を古い順に並べたものはどれですか？",
      choices: [
        "江戸→明治→大正→昭和",
        "江戸→大正→明治→昭和",
        "明治→江戸→大正→昭和",
      ],
      correctIndex: 0,
      explanation: "江戸、明治、大正、昭和の順です。",
    },
    {
      id: "challenge-history-onin",
      category: "歴史",
      prompt: "応仁の乱が起きた時代はどれですか？",
      choices: ["室町時代", "鎌倉時代", "江戸時代"],
      correctIndex: 0,
      explanation: "応仁の乱は室町時代に起きました。",
    },
    {
      id: "challenge-history-reform",
      category: "歴史",
      prompt: "古い順に正しく並んでいる改革はどれですか？",
      choices: [
        "享保の改革→寛政の改革→天保の改革",
        "寛政の改革→享保の改革→天保の改革",
        "天保の改革→享保の改革→寛政の改革",
      ],
      correctIndex: 0,
      explanation: "享保、寛政、天保の改革の順です。",
    },
    {
      id: "added-history-taika",
      category: "歴史",
      prompt: "645年に始まった政治改革として知られるものはどれですか？",
      choices: ["大化の改新", "享保の改革", "明治維新"],
      correctIndex: 0,
      explanation: "645年に始まった政治改革は大化の改新と呼ばれます。",
    },
    {
      id: "added-history-sekigahara",
      category: "歴史",
      prompt: "関ヶ原の戦いが起きた年はどれですか？",
      choices: ["1600年", "1467年", "1868年"],
      correctIndex: 0,
      explanation: "関ヶ原の戦いは1600年に起きました。",
    },
    {
      id: "added-history-dannoura",
      category: "歴史",
      prompt: "源平合戦の終盤、平氏が敗れた海戦はどれですか？",
      choices: ["壇ノ浦の戦い", "川中島の戦い", "桶狭間の戦い"],
      correctIndex: 0,
      explanation: "壇ノ浦の戦いで平氏が敗れ、源平合戦は終わりました。",
    },
    {
      id: "added-history-constitution",
      category: "歴史",
      prompt: "大日本帝国憲法が発布された年はどれですか？",
      choices: ["1889年", "1603年", "1947年"],
      correctIndex: 0,
      explanation: "大日本帝国憲法は1889年に発布されました。",
    },
    {
      id: "added-history-tokyo",
      category: "歴史",
      prompt: "江戸が東京と呼ばれるようになったのは、どの時代ですか？",
      choices: ["明治時代", "平安時代", "鎌倉時代"],
      correctIndex: 0,
      explanation: "明治時代の初めに、江戸は東京と改称されました。",
    },
  ],
}

const safetyBrainQuestionBank: BrainQuestion[] = [
  { id: "safety-earthquake", category: "防災", prompt: "強い地震で揺れているとき、まず取る行動はどれですか？", choices: ["丈夫な机の下などで頭を守る", "急いで外へ飛び出す", "エレベーターに乗る"], correctIndex: 0, explanation: "揺れている間は頭を守り、慌てて外へ飛び出さないことが大切です。" },
  { id: "safety-flood", category: "防災", prompt: "大雨で避難情報が出たとき、適切な行動はどれですか？", choices: ["明るいうちに安全な場所へ移動する", "川の様子を見に行く", "車で低い道を通る"], correctIndex: 0, explanation: "危険が迫る前に、川や低い場所を避けて安全な場所へ移動します。" },
  { id: "safety-fire", category: "防災", prompt: "火災で煙がある場所を避難するときの姿勢はどれですか？", choices: ["低い姿勢で移動する", "立ったまま走る", "その場で待ち続ける"], correctIndex: 0, explanation: "煙を吸いにくくするため、口元を覆い低い姿勢で避難します。" },
  { id: "health-heat", category: "健康", prompt: "暑い日に熱中症を防ぐ行動はどれですか？", choices: ["のどが渇く前から水分を取る", "水分を控える", "暑い部屋で我慢する"], correctIndex: 0, explanation: "水分をこまめに取り、涼しい場所や冷房も利用します。" },
  { id: "health-medicine", category: "健康", prompt: "薬の飲み方で安全なのはどれですか？", choices: ["決められた量と時間を守る", "調子で量を倍にする", "他人の薬を試す"], correctIndex: 0, explanation: "薬は医師や薬剤師の説明、薬袋の指示を守って使います。" },
  { id: "health-sudden", category: "健康", prompt: "突然ろれつが回らず片方の手足に力が入らないときはどうしますか？", choices: ["すぐに119番へ連絡する", "翌日まで様子を見る", "一人で車を運転する"], correctIndex: 0, explanation: "脳卒中などの可能性があるため、迷わず119番へ連絡します。" },
  { id: "fraud-phone", category: "防犯", prompt: "家族を名乗る電話で急にお金を求められたときはどうしますか？", choices: ["一度切り、元から知る番号へ確認する", "すぐ振り込む", "暗証番号を伝える"], correctIndex: 0, explanation: "電話を一度切り、普段使っている家族の番号や警察相談窓口へ確認します。" },
  { id: "fraud-card", category: "防犯", prompt: "警察や銀行を名乗る人からキャッシュカードを預かると言われたら？", choices: ["渡さず、正式な窓口へ確認する", "暗証番号と一緒に渡す", "玄関に置いておく"], correctIndex: 0, explanation: "警察や銀行職員が暗証番号を聞いたり、カードを預かったりすることはありません。" },
  { id: "fraud-message", category: "防犯", prompt: "身に覚えのない料金請求のメールが届いたらどうしますか？", choices: ["リンクを開かず公式窓口へ確認する", "記載番号へすぐ電話する", "カード番号を入力する"], correctIndex: 0, explanation: "メール内のリンクや番号は使わず、公式サイトなどから確認します。" },
  { id: "traffic-crossing", category: "交通", prompt: "横断歩道を渡る前に確認することはどれですか？", choices: ["左右の安全と車の停止", "信号だけ", "後ろだけ"], correctIndex: 0, explanation: "青信号でも左右を確認し、車が止まったことを確かめて渡ります。" },
  { id: "traffic-bicycle", category: "交通", prompt: "自転車に乗るとき安全のために大切なのはどれですか？", choices: ["ヘルメットを着用する", "傘を差して運転する", "スマートフォンを見ながら走る"], correctIndex: 0, explanation: "ヘルメットを着用し、ながら運転をしないことが大切です。" },
  { id: "traffic-night", category: "交通", prompt: "夜道を歩くとき、車から見えやすくする方法はどれですか？", choices: ["明るい服や反射材を使う", "黒い服だけ着る", "車道の中央を歩く"], correctIndex: 0, explanation: "明るい服や反射材、ライトを使うと運転者から見えやすくなります。" },
  { id: "common-119", category: "一般常識", prompt: "救急車や消防車を呼ぶ電話番号はどれですか？", choices: ["119", "110", "118"], correctIndex: 0, explanation: "火事や救急は119番、事件や事故で警察を呼ぶときは110番です。" },
  { id: "common-food", category: "一般常識", prompt: "冷凍食品を買った後の扱いで適切なのはどれですか？", choices: ["なるべく早く冷凍庫へ入れる", "長時間常温に置く", "暖かい場所に置く"], correctIndex: 0, explanation: "品質と安全を保つため、持ち帰ったら早めに冷凍庫へ入れます。" },
  { id: "common-password", category: "一般常識", prompt: "パスワード管理で安全なのはどれですか？", choices: ["他人に教えず使い回しを避ける", "全て同じにする", "玄関に貼る"], correctIndex: 0, explanation: "推測されにくいパスワードを使い、サービスごとの使い回しを避けます。" },
  { id: "safety-quake-gas", category: "防災", prompt: "地震の揺れが収まった直後、火の始末で正しいのはどれですか？", choices: ["揺れが収まってから落ち着いて火元を確認する", "揺れている最中に必ず鍋を押さえる", "火は使ったまま避難する"], correctIndex: 0, explanation: "身の安全を最優先にし、揺れが収まってから火元を確認します。避難時はガスの元栓を閉めブレーカーを落とします。" },
  { id: "safety-tsunami", category: "防災", prompt: "海の近くで強い揺れを感じたとき、正しい行動はどれですか？", choices: ["海の様子を見に行く", "津波警報を待たず、すぐ高い場所へ逃げる", "警報が出るまで自宅で待つ"], correctIndex: 1, explanation: "津波は揺れの後すぐ来ることがあります。警報を待たず、できるだけ高い場所へ避難します。" },
  { id: "safety-stock", category: "防災", prompt: "災害に備えた水の備蓄の目安として正しいのはどれですか？", choices: ["1人1日500ミリリットルを1日分", "備蓄は不要で水道を使う", "1人1日3リットルを目安に数日分"], correctIndex: 2, explanation: "飲料水は1人1日3リットルを目安に、最低3日分、できれば1週間分の備えが勧められています。" },
  { id: "safety-evac-level", category: "防災", prompt: "高齢者等避難（警戒レベル3）が出たとき、高齢の方や避難に時間がかかる方はどうしますか？", choices: ["危険な場所から避難を始める", "レベル5になるまで待つ", "外に出ず何もしない"], correctIndex: 0, explanation: "レベル3は、避難に時間がかかる方が危険な場所から避難を始める段階です。" },
  { id: "safety-blackout", category: "防災", prompt: "停電のとき、明かりとして安全性が高いのはどれですか？", choices: ["ろうそくを床に置く", "懐中電灯やLEDランタン", "ライターの火を持ち歩く"], correctIndex: 1, explanation: "ろうそくは火災の原因になります。電池式の懐中電灯やランタンを備えておきます。" },
  { id: "safety-typhoon", category: "防災", prompt: "台風が接近しているとき、してはいけないことはどれですか？", choices: ["窓の近くから離れる", "早めに避難場所を確認する", "田んぼや川の様子を見に行く"], correctIndex: 2, explanation: "用水路や川の様子を見に行って事故に遭う例が多くあります。外出は控えましょう。" },
  { id: "health-stroke-act", category: "健康", prompt: "顔のゆがみ、腕の力が入らない、言葉が出にくい。この3つを確認する合言葉は何ですか？", choices: ["FAST（ファスト）", "STOP（ストップ）", "REST（レスト）"], correctIndex: 0, explanation: "FASTは顔・腕・言葉の異常と、すぐ救急要請するTime（時間）を表す合言葉です。" },
  { id: "health-bp", category: "健康", prompt: "高血圧を防ぐ生活習慣として適切なのはどれですか？", choices: ["毎日しっかり濃い味にする", "塩分を控えめにする", "運動を一切しない"], correctIndex: 1, explanation: "減塩、適度な運動、節酒、適正体重の維持が血圧管理に役立ちます。" },
  { id: "health-fall", category: "健康", prompt: "家の中での転倒を防ぐ工夫として適切なのはどれですか？", choices: ["夜は暗いまま歩く", "靴下だけで滑りやすい床を歩く", "床の物を片づけ、段差に手すりや照明を付ける"], correctIndex: 2, explanation: "つまずきやすい物を片づけ、手すりや足元の照明を整えると転倒を減らせます。" },
  { id: "health-flu", category: "健康", prompt: "冬に感染症を防ぐ基本的な習慣はどれですか？", choices: ["外出後の手洗いとうがい、換気", "手洗いをしない", "窓を閉め切って人混みへ行く"], correctIndex: 0, explanation: "手洗い、換気、必要に応じたマスクとワクチン接種が基本の予防策です。" },
  { id: "health-sleep", category: "健康", prompt: "睡眠のとり方で健康によいのはどれですか？", choices: ["昼夜逆転の生活を続ける", "毎日ほぼ同じ時刻に寝起きする", "寝る直前まで強い光の画面を見る"], correctIndex: 1, explanation: "規則正しい睡眠が生活リズムを整えます。寝る前の強い光は眠りを妨げます。" },
  { id: "health-water-heat", category: "健康", prompt: "入浴時のヒートショックを防ぐ方法はどれですか？", choices: ["熱いお湯にすぐ肩まで浸かる", "飲酒後にすぐ入浴する", "脱衣所や浴室を暖めてから入る"], correctIndex: 2, explanation: "急な温度差が血圧を大きく変えるため、脱衣所と浴室を暖め、ぬるめの湯にします。" },
  { id: "fraud-refund", category: "防犯", prompt: "「還付金があるのでATMで手続きを」と電話で言われました。正しい対応はどれですか？", choices: ["ATMへ行かず、電話を切って役所に確認する", "指示どおりATMを操作する", "口座番号を教える"], correctIndex: 0, explanation: "ATMで還付金を受け取る手続きはありません。電話を切り、役所や警察へ相談します。" },
  { id: "fraud-giftcard", category: "防犯", prompt: "「電子マネーのカードを買って番号を教えて」と求められたら、どうしますか？", choices: ["言われた番号を伝える", "詐欺を疑い、番号を教えず相談する", "コンビニで急いで購入する"], correctIndex: 1, explanation: "電子マネーの番号を要求するのは詐欺の典型的な手口です。消費生活センターや警察に相談します。" },
  { id: "fraud-door", category: "防犯", prompt: "訪問販売で「今だけ契約すれば安い」と迫られたら、どうしますか？", choices: ["急いで契約書に署名する", "個人情報をすべて教える", "その場で契約せず、はっきり断る"], correctIndex: 2, explanation: "契約を急がせる勧誘は要注意です。必要なければ断り、困ったら消費者ホットライン188へ相談します。" },
  { id: "fraud-188", category: "防犯", prompt: "契約や悪質商法で困ったとき、相談できる全国共通の番号はどれですか？", choices: ["188（消費者ホットライン）", "119", "117"], correctIndex: 0, explanation: "188は最寄りの消費生活センターにつながる消費者ホットラインです。" },
  { id: "fraud-9110", category: "防犯", prompt: "詐欺かどうか迷う電話があったとき、緊急ではない警察への相談に使う番号はどれですか？", choices: ["#8000", "#9110（警察相談専用電話）", "#7119"], correctIndex: 1, explanation: "#9110は警察相談専用電話です。緊急のときは110番へ連絡します。" },
  { id: "fraud-sms", category: "防犯", prompt: "宅配業者を名乗るSMSに、不在通知のリンクがありました。どうしますか？", choices: ["すぐにリンクを開いて入力する", "知人にも転送する", "リンクを開かず、公式アプリや窓口で確認する"], correctIndex: 2, explanation: "偽SMSから偽サイトへ誘導する手口があります。リンクは開かず、公式の方法で確認します。" },
  { id: "fraud-record", category: "防犯", prompt: "詐欺電話を防ぐ対策として有効なのはどれですか？", choices: ["留守番電話や通話録音機能を使う", "知らない番号にも必ず出て個人情報を話す", "電話では家族構成を詳しく話す"], correctIndex: 0, explanation: "留守番電話や通話録音機能付きの電話は、犯人に警戒されて効果があります。" },
  { id: "traffic-bike-helmet", category: "交通", prompt: "自転車の交通ルールとして正しいのはどれですか？", choices: ["並んで走ってよい", "夜間はライトをつける", "歩道を高速で走る"], correctIndex: 1, explanation: "夜間はライトをつけ、車道の左側を通行するなど、ルールを守りましょう。" },
  { id: "traffic-car-senior", category: "交通", prompt: "車の運転中、安全のために正しいのはどれですか？", choices: ["眠くても少し我慢して走る", "飲酒後でも少量なら運転する", "体調が悪いときは運転を控える"], correctIndex: 2, explanation: "疲れや眠気、体調不良は事故につながります。飲酒運転は絶対にいけません。" },
  { id: "fraud-otp", category: "防犯", prompt: "電話やメールで認証番号を聞かれたとき、どうしますか？", choices: ["相手が名乗る会社を信じて伝える", "誰にも伝えず、公式窓口に確認する", "番号を紙に書いて玄関に貼る"], correctIndex: 1, explanation: "認証番号は本人確認に使われます。相手が誰でも教えず、公式窓口から確認します。" },
  { id: "fraud-investment", category: "防犯", prompt: "「必ずもうかる」と高額な投資を勧められたら、どうしますか？", choices: ["すぐに送金する", "家族や公的な相談窓口に確認する", "借金をして申し込む"], correctIndex: 1, explanation: "必ずもうかる投資はありません。契約や送金を急がず、周囲や相談窓口に確認します。" },
  { id: "fraud-support", category: "防犯", prompt: "パソコンに警告が出て、表示された番号へ電話するよう求められました。どうしますか？", choices: ["表示番号には電話せず、公式窓口へ相談する", "言われたとおり遠隔操作を許可する", "銀行の暗証番号を伝える"], correctIndex: 0, explanation: "偽の警告で電話や送金を求める手口があります。表示された番号には連絡しないでください。" },
  { id: "fraud-bank-card", category: "防犯", prompt: "銀行員を名乗る人から暗証番号を聞かれたら、どうしますか？", choices: ["本人確認のために教える", "電話を切り、銀行の公式番号へ確認する", "カードと一緒に渡す"], correctIndex: 1, explanation: "銀行が電話などで暗証番号を尋ねることはありません。公式窓口へ確認します。" },
  { id: "fraud-billing", category: "防犯", prompt: "利用した覚えのない料金の請求が届きました。まず何をしますか？", choices: ["記載のリンクからすぐ支払う", "記載された相手に個人情報を伝える", "請求元の公式窓口や消費生活センターに確認する"], correctIndex: 2, explanation: "身に覚えのない請求は、メールや書面の連絡先を使わず公式窓口などで確認します。" },
  { id: "fraud-delivery", category: "防犯", prompt: "宅配便の不在通知を名乗るSMSが届きました。安全な確認方法はどれですか？", choices: ["SMSのリンクを開いて個人情報を入力する", "公式アプリや配送会社の公式サイトで確認する", "認証番号を返信する"], correctIndex: 1, explanation: "SMSのリンクは偽サイトにつながることがあります。公式アプリやサイトから確認します。" },
  { id: "fraud-prize", category: "防犯", prompt: "「当選しました。受け取りのために手数料を払って」と連絡が来ました。どうしますか？", choices: ["支払わず、相手や連絡先を確認する", "すぐに指定口座へ振り込む", "キャッシュカードを郵送する"], correctIndex: 0, explanation: "賞金や景品の受け取りを口実にお金を求める手口があります。支払わず確認しましょう。" },
  { id: "fraud-contract", category: "防犯", prompt: "よく分からない契約書への署名をその場で求められたら、どうしますか？", choices: ["説明を聞かずに署名する", "契約せず持ち帰って内容を確認する", "空欄のまま署名する"], correctIndex: 1, explanation: "内容を理解できない契約はその場で結ばず、持ち帰って家族や相談窓口に確認します。" },
  { id: "fraud-family-code", category: "防犯", prompt: "家族から「電話番号が変わった」と急に連絡があり、お金を求められました。どうしますか？", choices: ["すぐに指定口座へ送る", "新しい番号だけに折り返す", "以前から知っている番号にかけて本人に確かめる"], correctIndex: 2, explanation: "以前から登録している番号へ連絡し、本人かどうかを確認してから対応します。" },
  { id: "fraud-consult", category: "防犯", prompt: "詐欺の被害にあったかもしれないと気づいたら、どうしますか？", choices: ["一人で抱え込まず、警察や金融機関へ早めに相談する", "相手の指示どおり秘密にする", "追加の費用を払って取り戻そうとする"], correctIndex: 0, explanation: "早めに警察や金融機関へ連絡し、消費者ホットライン188にも相談できます。" },
  { id: "health-chest-pain", category: "健康", prompt: "突然の強い胸の痛みや息苦しさが起きたとき、どうしますか？", choices: ["無理に動かず、すぐ119番へ連絡する", "数日後まで受診を待つ", "自分で車を運転して移動する"], correctIndex: 0, explanation: "重い病気の可能性があるため、ためらわず119番へ連絡してください。" },
  { id: "health-antibiotics", category: "健康", prompt: "風邪のような症状があるとき、抗菌薬の使い方で正しいのはどれですか？", choices: ["以前の残りを自分の判断で飲む", "医師の指示がある場合に使う", "家族の薬を分けてもらう"], correctIndex: 1, explanation: "抗菌薬は必要な場合に医師の指示で使い、残薬や他人の薬を自己判断で使いません。" },
  { id: "health-fever", category: "健康", prompt: "発熱や体調不良が続くとき、適切な対応はどれですか？", choices: ["無理をせず、医療機関や相談窓口に相談する", "自己判断で薬の量を増やす", "症状を隠して普段どおり過ごす"], correctIndex: 0, explanation: "症状が続く場合は医療機関などに相談し、薬は指示された使い方を守ります。" },
  { id: "health-blood-pressure", category: "健康", prompt: "高血圧について正しい説明はどれですか？", choices: ["自覚症状がなくても血圧が高い場合がある", "頭痛がなければ必ず正常である", "一度測ればその後は測らなくてよい"], correctIndex: 0, explanation: "高血圧は自覚症状がないこともあります。定期的な測定や医療機関への相談が大切です。" },
  { id: "health-diabetes", category: "健康", prompt: "糖尿病について適切な考え方はどれですか？", choices: ["症状がなければ検査は不要", "健診などで確認し、医療機関の指示に従う", "薬を自己判断で中断する"], correctIndex: 1, explanation: "糖尿病は初期に自覚症状が少ない場合もあるため、健診や医療機関で確認します。" },
  { id: "health-cancer-screening", category: "健康", prompt: "がん検診を受けるとき、適切なのはどれですか？", choices: ["年齢や検診内容を自治体や医療機関に確認する", "一度受けたら生涯受けなくてよい", "症状がなくても毎月すべての検査を受ける"], correctIndex: 0, explanation: "検診の対象や間隔は種類などで異なります。自治体や医療機関の案内を確認しましょう。" },
  { id: "health-medicine-leftover", category: "健康", prompt: "飲み残した薬があるとき、どうするのがよいですか？", choices: ["家族や友人に渡す", "自己判断で量を変えて使う", "医師や薬剤師に相談する"], correctIndex: 2, explanation: "薬を他の人に渡したり自己判断で使ったりせず、医師や薬剤師に相談します。" },
  { id: "health-infection", category: "健康", prompt: "感染症が流行しているときの予防として適切なのはどれですか？", choices: ["手洗いや換気を心がける", "体調不良でも無理に人混みへ行く", "手を洗わず食事をする"], correctIndex: 0, explanation: "手洗い、換気、体調に応じた休養など、基本的な対策を続けましょう。" },
  { id: "health-stroke-signs", category: "健康", prompt: "顔の片側が下がる、片腕に力が入らないなどの症状が急に出たら、どうしますか？", choices: ["すぐ119番へ連絡する", "翌日まで様子を見る", "自分で運転して受診する"], correctIndex: 0, explanation: "脳卒中の可能性がある症状です。時間をおかず119番へ連絡してください。" },
  { id: "health-checkup", category: "健康", prompt: "健康診断で再検査や受診を勧められたとき、どうしますか？", choices: ["症状がないので案内を無視する", "案内に従って医療機関に相談する", "他人の検査結果で判断する"], correctIndex: 1, explanation: "自覚症状がなくても、案内に従って医療機関で確認することが大切です。" },
  { id: "festival-gion", category: "一般常識", prompt: "祇園祭で知られる京都市の神社はどこですか？", choices: ["八坂神社", "浅草寺", "厳島神社"], correctIndex: 0, explanation: "祇園祭は京都市の八坂神社の祭礼です。" },
  { id: "festival-awa", category: "一般常識", prompt: "阿波おどりで知られる都道府県はどこですか？", choices: ["徳島県", "青森県", "長野県"], correctIndex: 0, explanation: "阿波おどりは徳島県を代表する伝統芸能・祭りです。" },
  { id: "festival-nebuta", category: "一般常識", prompt: "ねぶた祭で知られる県はどこですか？", choices: ["青森県", "沖縄県", "奈良県"], correctIndex: 0, explanation: "青森ねぶた祭は青森県青森市で行われる祭りです。" },
  { id: "festival-tenjin", category: "一般常識", prompt: "天神祭で知られる都市はどこですか？", choices: ["大阪市", "札幌市", "高松市"], correctIndex: 0, explanation: "天神祭は大阪天満宮の祭礼で、大阪市で行われます。" },
  { id: "festival-kanda", category: "一般常識", prompt: "神田祭で知られる東京都の神社はどこですか？", choices: ["神田明神", "出雲大社", "太宰府天満宮"], correctIndex: 0, explanation: "神田祭は東京都の神田明神の祭礼です。" },
  { id: "festival-hakata", category: "一般常識", prompt: "博多祇園山笠が行われる県はどこですか？", choices: ["福岡県", "静岡県", "岩手県"], correctIndex: 0, explanation: "博多祇園山笠は福岡市博多区で行われる祭りです。" },
  { id: "festival-takayama", category: "一般常識", prompt: "高山祭で知られる県はどこですか？", choices: ["岐阜県", "千葉県", "宮崎県"], correctIndex: 0, explanation: "高山祭は岐阜県高山市の祭りです。" },
  { id: "festival-sendai-tanabata", category: "一般常識", prompt: "七夕まつりで知られる東北地方の都市はどこですか？", choices: ["仙台市", "盛岡市", "秋田市"], correctIndex: 0, explanation: "仙台七夕まつりは宮城県仙台市で行われます。" },
  { id: "festival-nagasaki-kunchi", category: "一般常識", prompt: "長崎くんちが行われる県はどこですか？", choices: ["長崎県", "山梨県", "香川県"], correctIndex: 0, explanation: "長崎くんちは長崎市の諏訪神社の祭礼です。" },
  { id: "festival-sapporo-snow", category: "一般常識", prompt: "さっぽろ雪まつりが行われる都道府県はどこですか？", choices: ["北海道", "愛知県", "和歌山県"], correctIndex: 0, explanation: "さっぽろ雪まつりは北海道札幌市で開催されます。" },
  { id: "added-health-teeth", category: "健康", prompt: "歯と口を守る習慣として適切なのはどれですか？", choices: ["食後と寝る前に歯をみがき、入れ歯も洗う", "歯みがきは週に1回でよい", "入れ歯は洗わずにしまう"], correctIndex: 0, explanation: "歯と入れ歯を清潔に保つと、食事や全身の健康を守りやすくなります。" },
  { id: "added-health-shoes", category: "健康", prompt: "歩きやすく転びにくい靴はどれですか？", choices: ["かかとがなく、サイズも大きい靴", "サイズが合い、かかとが安定して滑りにくい靴", "底がすり減った靴"], correctIndex: 1, explanation: "足に合い、かかとが安定し、滑りにくい靴は転倒予防に役立ちます。" },
  { id: "added-health-indoor-heat", category: "健康", prompt: "暑い日に室内で熱中症を防ぐ方法はどれですか？", choices: ["エアコンを使わず我慢する", "水分を控え、窓を閉め切る", "エアコンや扇風機を使い、水分を取る"], correctIndex: 2, explanation: "室内でも熱中症になります。涼しくし、のどが渇く前から水分を取ります。" },
  { id: "added-health-meal", category: "健康", prompt: "毎日の食事で心がけたいのはどれですか？", choices: ["主食・主菜・副菜をそろえる", "お菓子だけですませる", "同じ汁物だけを続ける"], correctIndex: 0, explanation: "主食、主菜、副菜をそろえると、必要な栄養を取りやすくなります。" },
  { id: "added-health-walk", category: "健康", prompt: "体調に合わせた歩き方として適切なのはどれですか？", choices: ["息が苦しくても速度を上げる", "会話できる程度の速さで無理なく歩く", "痛みがあっても休まない"], correctIndex: 1, explanation: "会話できる速さで歩き、痛みや息苦しさがあれば休みます。" },
  { id: "added-health-eyes", category: "健康", prompt: "見え方が急に変わったとき、適切な対応はどれですか？", choices: ["自然に戻るまで何もしない", "他人の眼鏡で様子を見る", "早めに眼科へ相談する"], correctIndex: 2, explanation: "急な見え方の変化は早めに眼科で確認します。" },
  { id: "added-health-hearing", category: "健康", prompt: "聞き返しが増えたとき、どうするとよいですか？", choices: ["耳鼻咽喉科やかかりつけ医に相談する", "テレビの音を最大にして我慢する", "会話を避ける"], correctIndex: 0, explanation: "聞こえにくさが続くときは、耳鼻咽喉科やかかりつけ医に相談します。" },
  { id: "added-health-smoke", category: "健康", prompt: "たばこと健康について適切なのはどれですか？", choices: ["本数を増やしたほうがよい", "吸わない、またはやめることが健康によい", "室内で吸えば影響はない"], correctIndex: 1, explanation: "たばこは吸わないこと、やめることが健康によいとされています。" },
  { id: "added-health-bowel", category: "健康", prompt: "便に血が混じる、または便通が急に変わって続くときはどうしますか？", choices: ["市販薬を増やして様子を見る", "誰にも言わず我慢する", "医療機関に相談する"], correctIndex: 2, explanation: "便の急な変化や血が続くときは、自己判断せず医療機関に相談します。" },
  { id: "added-health-cough", category: "健康", prompt: "咳やくしゃみが出るときのマナーとして適切なのはどれですか？", choices: ["口や鼻を覆い、その後に手を洗う", "手で覆わず人に向かってする", "手を洗わず食事をする"], correctIndex: 0, explanation: "口や鼻をティッシュや袖で覆い、あとで手を洗うと感染を広げにくくなります。" },
  { id: "added-medical-notebook", category: "医療", prompt: "お薬手帳の使い方として適切なのはどれですか？", choices: ["家にしまったままにしている", "受診や薬局で見せ、薬の記録を残す", "家族の記録と混ぜて書く"], correctIndex: 1, explanation: "お薬手帳は受診や薬局で見せ、飲んでいる薬を確認してもらいます。" },
  { id: "added-medical-doctor", category: "医療", prompt: "かかりつけ医がいるとよい理由はどれですか？", choices: ["病状や薬を継続して相談できる", "症状があっても受診しなくてよい", "検査は一度受ければ生涯不要になる"], correctIndex: 0, explanation: "かかりつけ医がいると、体調や薬のことを継続して相談できます。" },
  { id: "added-medical-7119", category: "医療", prompt: "すぐに救急車を呼ぶべきか迷ったとき、地域によって使える相談番号はどれですか？", choices: ["117", "#7119（救急安心センター）", "177"], correctIndex: 1, explanation: "地域によっては #7119 で相談できます。意識がない、強い痛みなど緊急のときは119番です。" },
  { id: "added-medical-generic", category: "医療", prompt: "ジェネリック医薬品（後発医薬品）について適切なのはどれですか？", choices: ["自分で錠剤を割って代用する", "希望を医師や薬剤師に相談する", "他人の薬と交換する"], correctIndex: 1, explanation: "後発医薬品を希望する場合は、医師や薬剤師に相談します。" },
  { id: "added-medical-prescription", category: "医療", prompt: "保険の処方箋は、特別な記載がなければいつまで使えますか？", choices: ["発行日から1年", "期限はない", "交付日を含めて4日以内"], correctIndex: 2, explanation: "特別な記載がなければ、処方箋は交付された日を含めて4日以内に薬局へ出します。" },
  { id: "added-medical-card", category: "医療", prompt: "医療機関を受診するとき、持っていくものとして適切なのはどれですか？", choices: ["マイナ保険証または資格確認書", "他人の保険証", "何も持たずに行く"], correctIndex: 0, explanation: "マイナ保険証または資格確認書を使い、他人のものは使いません。" },
  { id: "added-medical-second", category: "医療", prompt: "別の医師の意見を聞きたいとき、適切なのはどれですか？", choices: ["主治医に無断で治療を中断する", "主治医に相談し、紹介状などを依頼する", "インターネットの体験談だけで決める"], correctIndex: 1, explanation: "別の医師の意見を聞くときは、主治医に相談して資料や紹介状を依頼します。" },
  { id: "added-medical-result", category: "医療", prompt: "血液検査などの結果について適切なのはどれですか？", choices: ["数値の意味は医師の説明を聞く", "自分だけで病気を決める", "結果を見ずに捨てる"], correctIndex: 0, explanation: "検査の数値は、医師の説明を聞いて次の対応を相談します。" },
  { id: "added-medical-night", category: "医療", prompt: "休日や夜間に具合が悪くなったとき、まず考えたいのはどれですか？", choices: ["必ず自分で車を運転する", "症状が重ければ119番、迷えば相談窓口を使う", "翌朝までどんな症状でも待つ"], correctIndex: 1, explanation: "緊急の症状は119番です。急ぎか迷うときは #7119 などの相談窓口を使えます。" },
  { id: "added-medical-question", category: "医療", prompt: "診察で薬や治療の説明が分からなかったときはどうしますか？", choices: ["分かったふりをして帰る", "質問せずに薬を自己判断で変える", "その場で質問し、メモやお薬手帳に残す"], correctIndex: 2, explanation: "分からないことはその場で質問し、メモやお薬手帳に残すとあとで確認できます。" },
  { id: "added-common-capital", category: "一般常識", prompt: "日本の首都はどこですか？", choices: ["大阪市", "東京都", "札幌市"], correctIndex: 1, explanation: "日本の首都は東京都です。" },
  { id: "added-common-hokkaido", category: "一般常識", prompt: "日本で面積が一番大きい都道府県はどこですか？", choices: ["北海道", "沖縄県", "東京都"], correctIndex: 0, explanation: "日本で面積が一番大きい都道府県は北海道です。" },
  { id: "added-common-fuji", category: "一般常識", prompt: "日本で一番高い山はどれですか？", choices: ["浅間山", "阿蘇山", "富士山"], correctIndex: 2, explanation: "日本で一番高い山は富士山で、静岡県と山梨県にまたがります。" },
  { id: "added-common-left", category: "一般常識", prompt: "日本の車は、道路のどちら側を通りますか？", choices: ["左側", "右側", "中央だけ"], correctIndex: 0, explanation: "日本の車は道路の左側を通行します。" },
  { id: "added-common-seasons", category: "一般常識", prompt: "日本の四季を順に並べたものはどれですか？", choices: ["夏・春・冬・秋", "春・夏・秋・冬", "冬・秋・夏・春"], correctIndex: 1, explanation: "日本の四季は、春、夏、秋、冬の順です。" },
  { id: "added-common-yen", category: "一般常識", prompt: "日本の通貨はどれですか？", choices: ["ドル", "ユーロ", "円"], correctIndex: 2, explanation: "日本の通貨は円です。" },
  { id: "added-common-newyear", category: "一般常識", prompt: "元日は何月何日ですか？", choices: ["1月1日", "1月15日", "12月31日"], correctIndex: 0, explanation: "元日は1月1日です。" },
  { id: "added-common-week", category: "一般常識", prompt: "1週間は何日ですか？", choices: ["5日", "7日", "10日"], correctIndex: 1, explanation: "1週間は7日です。" },
  { id: "added-common-reiwa", category: "一般常識", prompt: "2019年から使われている日本の元号はどれですか？", choices: ["平成", "昭和", "令和"], correctIndex: 2, explanation: "2019年5月から使われている元号は令和です。" },
  { id: "added-common-respect", category: "一般常識", prompt: "敬老の日はいつですか？", choices: ["9月の第3月曜日", "5月5日", "1月1日"], correctIndex: 0, explanation: "敬老の日は9月の第3月曜日です。" },
  { id: "added-common-rainbow", category: "一般常識", prompt: "虹は、ふつう何色と数えますか？", choices: ["5色", "7色", "9色"], correctIndex: 1, explanation: "虹は、赤・橙・黄・緑・青・藍・紫の7色と数えます。" },
  { id: "added-common-moon", category: "一般常識", prompt: "地球の周りを回っている衛星はどれですか？", choices: ["太陽", "月", "金星"], correctIndex: 1, explanation: "地球の衛星は月です。太陽は恒星、金星は惑星です。" },
  { id: "added-common-year", category: "一般常識", prompt: "ふつうの1年は何日ですか？", choices: ["365日", "360日", "400日"], correctIndex: 0, explanation: "ふつうの1年は365日です。うるう年は366日になります。" },
  { id: "added-common-bird", category: "一般常識", prompt: "日本の国鳥はどれですか？", choices: ["スズメ", "ツル", "キジ"], correctIndex: 2, explanation: "日本の国鳥はキジです。" },
  { id: "added-common-signal", category: "一般常識", prompt: "歩行者用信号で、渡ってよい色はどれですか？", choices: ["赤", "黄", "青"], correctIndex: 2, explanation: "日本では進んでよい信号を青と呼びます。" },
  { id: "added-common-post", category: "一般常識", prompt: "日本の郵便番号は何桁ですか？", choices: ["5桁", "7桁", "9桁"], correctIndex: 1, explanation: "日本の郵便番号は7桁です。" },
  { id: "added-common-rings", category: "一般常識", prompt: "オリンピックの輪は、何色ありますか？", choices: ["3色", "5色", "7色"], correctIndex: 1, explanation: "オリンピックの輪は、青・黄・黒・緑・赤の5色です。" },
  { id: "added-common-ice", category: "一般常識", prompt: "水が氷になる温度はどれですか？", choices: ["0度", "10度", "100度"], correctIndex: 0, explanation: "水は0度で凍り、100度で沸騰します。" },
  { id: "added-common-pacific", category: "一般常識", prompt: "日本の東側にある大きな海はどれですか？", choices: ["日本海", "太平洋", "瀬戸内海"], correctIndex: 1, explanation: "日本の東側は太平洋、西側は日本海です。" },
  { id: "added-common-prefecture", category: "一般常識", prompt: "日本の都道府県はいくつですか？", choices: ["43", "47", "50"], correctIndex: 1, explanation: "日本の都道府県は、1都1道2府43県の47です。" },
  { id: "added-kanji-sakana", category: "漢字", prompt: "「魚」の読み方はどれですか？", choices: ["さかな", "とり", "にく"], correctIndex: 0, explanation: "魚は「さかな」と読みます。" },
  { id: "added-kanji-tai", category: "漢字", prompt: "「鯛」の読み方はどれですか？", choices: ["たい", "まぐろ", "さば"], correctIndex: 0, explanation: "鯛は「たい」と読みます。" },
  { id: "added-kanji-maguro", category: "漢字", prompt: "「鮪」の読み方はどれですか？", choices: ["えび", "まぐろ", "いか"], correctIndex: 1, explanation: "鮪は「まぐろ」と読みます。" },
  { id: "added-kanji-sake", category: "漢字", prompt: "「鮭」の読み方はどれですか？", choices: ["ふぐ", "かに", "さけ"], correctIndex: 2, explanation: "鮭は「さけ」と読みます。" },
  { id: "added-kanji-aji", category: "漢字", prompt: "「鯵」の読み方はどれですか？", choices: ["あじ", "ひらめ", "たこ"], correctIndex: 0, explanation: "鯵は「あじ」と読みます。" },
  { id: "added-kanji-iwashi", category: "漢字", prompt: "「鰯」の読み方はどれですか？", choices: ["うなぎ", "いわし", "かき"], correctIndex: 1, explanation: "鰯は「いわし」と読みます。" },
  { id: "added-kanji-unagi", category: "漢字", prompt: "「鰻」の読み方はどれですか？", choices: ["くらげ", "えび", "うなぎ"], correctIndex: 2, explanation: "鰻は「うなぎ」と読みます。" },
  { id: "added-kanji-tako", category: "漢字", prompt: "「蛸」の読み方はどれですか？", choices: ["たこ", "いか", "かに"], correctIndex: 0, explanation: "蛸は「たこ」と読みます。" },
  { id: "added-kanji-kani", category: "漢字", prompt: "「蟹」の読み方はどれですか？", choices: ["えび", "かに", "あわび"], correctIndex: 1, explanation: "蟹は「かに」と読みます。" },
  { id: "added-kanji-saba", category: "漢字", prompt: "「鯖」の読み方はどれですか？", choices: ["たい", "ふぐ", "さば"], correctIndex: 2, explanation: "鯖は「さば」と読みます。" },
  { id: "added-season-setsubun", category: "季節", prompt: "節分は、いつごろですか？", choices: ["2月3日ごろ", "5月5日", "9月15日"], correctIndex: 0, explanation: "節分は立春の前日で、2月3日ごろです。" },
  { id: "added-season-beans", category: "季節", prompt: "節分にまくものはどれですか？", choices: ["米", "豆", "麦"], correctIndex: 1, explanation: "節分には豆をまいて、福を呼び邪気を払います。" },
  { id: "added-season-hina", category: "季節", prompt: "ひな祭りは何月何日ですか？", choices: ["5月5日", "7月7日", "3月3日"], correctIndex: 2, explanation: "ひな祭りは3月3日です。" },
  { id: "added-season-children", category: "季節", prompt: "こどもの日は何月何日ですか？", choices: ["5月5日", "3月3日", "11月15日"], correctIndex: 0, explanation: "こどもの日は5月5日で、端午の節句でもあります。" },
  { id: "added-season-tanabata", category: "季節", prompt: "七夕は何月何日ですか？", choices: ["8月15日", "7月7日", "1月7日"], correctIndex: 1, explanation: "七夕は7月7日です。" },
  { id: "added-season-obon", category: "季節", prompt: "お盆は、いつごろですか？", choices: ["1月1日", "12月31日", "8月13日ごろ"], correctIndex: 2, explanation: "お盆は8月13日ごろから16日ごろまで行う地域が多いです。" },
  { id: "added-season-moon", category: "季節", prompt: "十五夜のお月見は、いつごろですか？", choices: ["秋の満月の夜", "元日", "春分の日"], correctIndex: 0, explanation: "十五夜は旧暦8月15日で、秋の満月の夜にススキや月見だんごを供えます。" },
  { id: "added-season-shichigosan", category: "季節", prompt: "七五三は何月何日ですか？", choices: ["8月15日", "11月15日", "1月7日"], correctIndex: 1, explanation: "七五三は11月15日に、子どもの成長を祝います。" },
  { id: "added-season-winter", category: "季節", prompt: "冬至に食べるとされるものはどれですか？", choices: ["さくらもち", "柏餅", "かぼちゃ"], correctIndex: 2, explanation: "冬至には、かぼちゃを食べる習慣があります。" },
  { id: "added-season-yearend", category: "季節", prompt: "大晦日は何月何日ですか？", choices: ["12月31日", "1月1日", "12月1日"], correctIndex: 0, explanation: "大晦日は1年の最後の日、12月31日です。" },
]

const addedSafetyQuestionIds = {
  防犯: new Set([
    "fraud-otp",
    "fraud-investment",
    "fraud-support",
    "fraud-bank-card",
    "fraud-billing",
    "fraud-delivery",
    "fraud-prize",
    "fraud-contract",
    "fraud-family-code",
    "fraud-consult",
  ]),
  健康: new Set([
    "health-chest-pain",
    "health-antibiotics",
    "health-fever",
    "health-blood-pressure",
    "health-diabetes",
    "health-cancer-screening",
    "health-medicine-leftover",
    "health-infection",
    "health-stroke-signs",
    "health-checkup",
    "added-health-teeth",
    "added-health-shoes",
    "added-health-indoor-heat",
    "added-health-meal",
    "added-health-walk",
    "added-health-eyes",
    "added-health-hearing",
    "added-health-smoke",
    "added-health-bowel",
    "added-health-cough",
  ]),
  医療: new Set([
    "added-medical-notebook",
    "added-medical-doctor",
    "added-medical-7119",
    "added-medical-generic",
    "added-medical-prescription",
    "added-medical-card",
    "added-medical-second",
    "added-medical-result",
    "added-medical-night",
    "added-medical-question",
  ]),
  一般常識: new Set([
    "festival-gion",
    "festival-awa",
    "festival-nebuta",
    "festival-tenjin",
    "festival-kanda",
    "festival-hakata",
    "festival-takayama",
    "festival-sendai-tanabata",
    "festival-nagasaki-kunchi",
    "festival-sapporo-snow",
    "added-common-capital",
    "added-common-hokkaido",
    "added-common-fuji",
    "added-common-left",
    "added-common-seasons",
    "added-common-yen",
    "added-common-newyear",
    "added-common-week",
    "added-common-reiwa",
    "added-common-respect",
    "added-common-rainbow",
    "added-common-moon",
    "added-common-year",
    "added-common-bird",
    "added-common-signal",
    "added-common-post",
    "added-common-rings",
    "added-common-ice",
    "added-common-pacific",
    "added-common-prefecture",
  ]),
  漢字: new Set([
    "added-kanji-sakana",
    "added-kanji-tai",
    "added-kanji-maguro",
    "added-kanji-sake",
    "added-kanji-aji",
    "added-kanji-iwashi",
    "added-kanji-unagi",
    "added-kanji-tako",
    "added-kanji-kani",
    "added-kanji-saba",
  ]),
  季節: new Set([
    "added-season-setsubun",
    "added-season-beans",
    "added-season-hina",
    "added-season-children",
    "added-season-tanabata",
    "added-season-obon",
    "added-season-moon",
    "added-season-shichigosan",
    "added-season-winter",
    "added-season-yearend",
  ]),
} as const

function includeAddedBrainQuestion(
  questions: BrainQuestion[],
  difficulty: BrainDifficulty,
  roundIndex: number,
  usedPrompts: Set<string> = new Set(),
): BrainQuestion[] {
  const categories = ["防犯", "健康", "医療", "一般常識", "漢字", "季節", "歴史"] as const
  const category = categories[roundIndex % categories.length]
  const pool =
    category === "歴史"
      ? brainQuestionBank[difficulty === "easy" ? "normal" : difficulty].filter(
          (question) => question.id.startsWith("added-history-"),
        )
      : safetyBrainQuestionBank.filter((question) =>
          addedSafetyQuestionIds[category].has(question.id),
        )
  if (pool.length === 0) return questions

  const start = Math.floor(roundIndex / categories.length) % pool.length
  const selected =
    Array.from(
      { length: pool.length },
      (_, offset) => pool[(start + offset) % pool.length],
    ).find(
      (question) =>
        !usedPrompts.has(question.prompt) &&
        !questions.some((item) => item.prompt === question.prompt),
    ) ?? pool[start]
  let replacementIndex = questions.findIndex(
    (question) => question.category === category,
  )
  if (replacementIndex < 0 && category === "歴史") {
    replacementIndex = questions.findIndex(
      (question) => question.category === "間違い探し",
    )
  }
  if (replacementIndex < 0 && (category === "防犯" || category === "健康" || category === "医療")) {
    replacementIndex = questions.findIndex((question) =>
      ["防犯", "健康", "医療", "防災", "交通", "一般常識"].includes(
        question.category,
      ),
    )
  }
  if (replacementIndex < 0 && (category === "漢字" || category === "季節")) {
    for (let index = questions.length - 1; index >= 0; index -= 1) {
      if (
        ["防犯", "健康", "医療", "防災", "交通", "一般常識"].includes(
          questions[index].category,
        )
      ) {
        replacementIndex = index
        break
      }
    }
  }
  if (replacementIndex < 0) {
    replacementIndex = questions.findIndex(
      (question) =>
        question.category !== "図形" &&
        !["防犯", "健康", "医療", "防災", "交通"].includes(question.category),
    )
  }
  if (replacementIndex < 0) {
    replacementIndex = questions.findIndex(
      (question) => question.category !== "図形",
    )
  }
  if (replacementIndex < 0) return questions
  return questions.map((question, index) =>
    index === replacementIndex
      ? { ...selected, id: crypto.randomUUID() }
      : question,
  )
}

const shapeQuestionBank: Record<BrainDifficulty, BrainQuestion[]> = {
  easy: [
    {
      id: "shape-easy-sequence",
      category: "図形",
      prompt: "○・△・○・△と並んでいます。次の図形はどれですか？",
      choices: ["○（丸）", "△（三角）", "□（四角）"],
      correctIndex: 0,
      explanation: "丸と三角が交互に並んでいるので、次は丸です。",
    },
    {
      id: "shape-easy-direction",
      category: "図形",
      prompt: "向きが一つだけ違う図形はどれですか？ ▲・▲・▼",
      choices: ["左の▲", "真ん中の▲", "右の▼"],
      correctIndex: 2,
      explanation: "右の三角だけが下を向いています。",
    },
    {
      id: "shape-easy-count",
      category: "図形",
      prompt: "四角はいくつありますか？ □・○・□・△・□",
      choices: ["2つ", "3つ", "4つ"],
      correctIndex: 1,
      explanation: "四角は左、中央、右の3つです。",
    },
  ],
  normal: [
    {
      id: "shape-normal-rotation",
      category: "図形",
      prompt: "矢印が90度ずつ右へ回ります。↑・→・↓・？",
      choices: ["←", "↑", "→"],
      correctIndex: 0,
      explanation: "下向きの次は左向きです。",
    },
    {
      id: "shape-normal-reverse",
      category: "図形",
      prompt: "○・△・□を左右反対の順に並べるとどれですか？",
      choices: ["□・△・○", "△・○・□", "○・□・△"],
      correctIndex: 0,
      explanation: "並びを逆にすると、四角・三角・丸です。",
    },
    {
      id: "shape-normal-pair",
      category: "図形",
      prompt: "■・□□・■・□□と並んでいます。次はどれですか？",
      choices: ["■", "□", "■■"],
      correctIndex: 0,
      explanation: "黒四角1つと白四角2つが交互に並んでいます。",
    },
  ],
  challenge: [
    {
      id: "shape-challenge-double",
      category: "図形",
      prompt: "○・△・□・○○・△△と並んでいます。次はどれですか？",
      choices: ["□□", "○○○", "△△△"],
      correctIndex: 0,
      explanation: "丸・三角・四角の順で、2巡目は図形が2つずつになります。",
    },
    {
      id: "shape-challenge-direction",
      category: "図形",
      prompt: "▲・△・▼・▽・▲と並んでいます。次はどれですか？",
      choices: ["△", "▼", "▽"],
      correctIndex: 0,
      explanation: "上向き黒、上向き白、下向き黒、下向き白の順です。",
    },
    {
      id: "shape-challenge-grid",
      category: "図形",
      prompt: "上段が○・△、下段が△・？です。縦横で同じ図形が重ならない「？」はどれですか？",
      choices: ["○", "△", "□"],
      correctIndex: 0,
      explanation: "右列を三角と丸にすると、縦横で同じ図形が重なりません。",
    },
  ],
}

const differencePairs = {
  normal: [
    ["春・夏・秋・冬", "春・夏・秌・冬"],
    ["赤・青・黄・緑", "赤・青・黄・縁"],
    ["月・火・水・木・金", "月・火・氷・木・金"],
    ["梅・桃・桜・藤", "梅・桃・楼・藤"],
    ["東・西・南・北", "東・西・商・北"],
  ],
  challenge: [
    ["東京・京都・大阪・神戸", "東京・京都・大坂・神戸"],
    ["札幌・仙台・横浜・名古屋", "札幌・仙台・横浜・名古尾"],
    ["一月・三月・五月・七月", "一月・三月・互月・七月"],
    ["松・竹・梅・桜・菊", "松・竹・毎・桜・菊"],
    ["北海道・本州・四国・九州", "北海道・本州・四国・丸州"],
  ],
} as const

function createDifferenceQuestion(
  difficulty: "normal" | "challenge",
  playIndex: number,
): BrainQuestion {
  const pairs = differencePairs[difficulty]
  const [original, changed] = pairs[playIndex % pairs.length]
  return {
    id: crypto.randomUUID(),
    category: "間違い探し",
    prompt: `見本「${original}」と一文字違うのはどれですか？`,
    choices: [original, changed, original],
    correctIndex: 1,
    explanation: `2番だけが見本の「${original}」と一文字違います。`,
  }
}

function createEasyAttentionQuestion(playIndex: number): BrainQuestion {
  const digits = ["1", "2", "3", "4", "5"]
  const target = digits[playIndex % digits.length]
  const length = 7 + (playIndex % 4)
  const sequence = Array.from(
    { length },
    (_, index) => digits[(index * 2 + playIndex) % digits.length],
  )
  const count = sequence.filter((digit) => digit === target).length
  return {
    id: crypto.randomUUID(),
    category: "注意",
    prompt: `次の並びに「${target}」はいくつありますか？ ${sequence.join("・")}`,
    choices: [
      `${Math.max(0, count - 1)}個`,
      `${count}個`,
      `${count + 1}個`,
    ],
    correctIndex: 1,
    explanation: `「${target}」は${count}個あります。`,
  }
}

function createShapeQuestion(
  difficulty: BrainDifficulty,
  playIndex: number,
): BrainQuestion {
  const symbols = ["○", "△", "□", "☆", "◇"]
  const target = symbols[playIndex % symbols.length]
  const length =
    difficulty === "challenge"
      ? 13 + (playIndex % 4)
      : difficulty === "normal"
        ? 9 + (playIndex % 3)
        : 6 + (playIndex % 3)
  const sequence = Array.from(
    { length },
    (_, index) =>
      symbols[
        (index *
            (difficulty === "challenge"
              ? 3
              : difficulty === "normal"
                ? 2
                : 1) +
          playIndex) %
          symbols.length
      ],
  )
  const count = sequence.filter((symbol) => symbol === target).length
  return {
    id: crypto.randomUUID(),
    category: "図形",
    prompt: `次の並びに「${target}」はいくつありますか？ ${sequence.join("・")}`,
    choices: [
      `${Math.max(0, count - 1)}個`,
      `${count}個`,
      `${count + 1}個`,
    ],
    correctIndex: 1,
    explanation: `左から確認すると「${target}」は${count}個あります。`,
  }
}

const supabase = () =>
  createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
let mediaBucketReady = false;

async function ensureMediaBucket() {
  if (mediaBucketReady) return;
  const client = supabase();
  const { data } = await client.storage.getBucket(mediaBucket);
  if (data) {
    const { error } = await client.storage.updateBucket(mediaBucket, {
      fileSizeLimit: maxMediaVideoSize,
      allowedMimeTypes: mediaAllowedMimeTypes,
    });
    if (error) throw error;
  } else {
    const { error } = await client.storage.createBucket(mediaBucket, {
      public: false,
      fileSizeLimit: maxMediaVideoSize,
      allowedMimeTypes: mediaAllowedMimeTypes,
    });
    if (error) {
      if (!error.message.toLowerCase().includes("already exists")) throw error;
      const { error: updateError } = await client.storage.updateBucket(
        mediaBucket,
        {
          fileSizeLimit: maxMediaVideoSize,
          allowedMimeTypes: mediaAllowedMimeTypes,
        },
      );
      if (updateError) throw updateError;
    }
  }
  mediaBucketReady = true;
}

const initialMessages: Message[] = [
  {
    id: "seed-1",
    sender: "さくら",
    text: "土曜なら行けるよ！",
    createdAt: "2025-01-01T09:38:00+09:00",
    avatar: "mint",
  },
  {
    id: "seed-2",
    sender: "奈々",
    text: "私も土曜なら大丈夫！",
    createdAt: "2025-01-01T09:40:00+09:00",
    avatar: "peach",
  },
  {
    id: "seed-3",
    sender: "大輔",
    text: "土曜なら私も行くね。",
    createdAt: "2025-01-01T09:41:00+09:00",
    avatar: "sand",
  },
];

app.use("*", logger(console.log));
app.onError((error, c) => {
  console.error("Unhandled server error", error);
  return c.json({ error: "サーバーでエラーが起きました。時間をおいてもう一度お試しください。" }, 500);
});
app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-Session-Token",
      "X-Group-Id",
    ],
    allowMethods: ["GET", "POST", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  }),
);

async function getSession(token?: string): Promise<Session | null> {
  if (!token) return null;
  const session = (await kv.get(`sawakai:session:${token}`)) as
    | Session
    | undefined;
  return session && session.expiresAt >= Date.now() ? session : null;
}

function dataKey(groupId: string, type: string): string {
  if (groupId === defaultGroupId) {
    const legacy: Record<string, string> = {
      messages: "sawakai:messages",
      members: "sawakai:members",
      analytics: "sawakai:analytics",
    };
    if (legacy[type]) return legacy[type];
  }
  return `sawakai:group:${groupId}:${type}`;
}

async function getGroups(): Promise<Group[]> {
  const stored = (await kv.get(groupsKey)) as Group[] | undefined;
  if (stored) {
    const migrated = stored.map((group) =>
      group.id === defaultGroupId &&
      (group.name === "週末のごはん会" ||
        group.name === "週末のご飯会" ||
        group.name === "茶話会チャット" ||
        group.name === "茶話会・みんなで能脳活" ||
        group.name === "茶話会・もんなで能活")
        ? { ...group, name: "茶話会・みんなで脳活" }
        : group,
    );
    if (migrated.some((group, index) => group.name !== stored[index].name)) {
      await kv.set(groupsKey, migrated);
    }
    return migrated;
  }
  const name =
    ((await kv.get("sawakai:group-name")) as string | undefined) ??
    "茶話会・みんなで脳活";
  const inviteCode =
    ((await kv.get("sawakai:invite-code")) as string | undefined) ??
    defaultInviteCode;
  const groups: Group[] = [
    {
      id: defaultGroupId,
      name,
      inviteCode,
      createdAt: new Date().toISOString(),
      adminNames: [],
      createdBy: undefined,
    },
  ];
  await kv.set(groupsKey, groups);
  return groups;
}

async function updateGroup(groupId: string, patch: Partial<Group>) {
  const groups = await getGroups();
  const next = groups.map((group) =>
    group.id === groupId ? { ...group, ...patch } : group,
  );
  await kv.set(groupsKey, next);
  return next.find((group) => group.id === groupId);
}

async function getWebPush() {
  const module = await import("npm:web-push@3.6.7");
  return module.default ?? module;
}

async function getVapidKeys(): Promise<VapidKeys> {
  const key = "sawakai:vapid-keys";
  const stored = (await kv.get(key)) as VapidKeys | undefined;
  if (stored?.publicKey && stored.privateKey) return stored;
  const webPush = await getWebPush();
  const generated = webPush.generateVAPIDKeys() as VapidKeys;
  await kv.set(key, generated);
  return generated;
}

async function getPushDevices(groupId: string): Promise<PushDevice[]> {
  return (
    ((await kv.get(dataKey(groupId, "push-devices"))) as
      | PushDevice[]
      | undefined) ?? []
  );
}

type PushNotificationOptions = {
  recipientNames?: Set<string>;
  endpoint?: string;
  title?: string;
  body?: string;
  tag?: string;
  // 本文をプレビュー設定に関係なくそのまま表示する（電話通知用）
  fixedBody?: boolean;
  ttlSeconds?: number;
  urgent?: boolean;
  // 電話は夜間設定で止めない。メッセージの夜間設定はそのまま
  bypassQuietHours?: boolean;
  // 同じ通知の古い配信が、あとから届いて新しい案内を上書きしないようにする
  eventAt?: number;
  // テスト通知で、未読が0でもアイコンに数字が出るようにする
  badgeFloor?: number;
};

async function badgeCountForName(name: string): Promise<number> {
  const sessions = (
    (await kv.getByPrefix("sawakai:session:")) as Session[]
  ).filter(
    (session) =>
      session?.name === name &&
      typeof session.expiresAt === "number" &&
      session.expiresAt >= Date.now(),
  );
  const now = Date.now();
  let total = 0;
  for (const group of await getGroups()) {
    const members = await getMembers(group.id);
    if (!members.some((member) => member.name === name)) continue;
    if (sessions.length) {
      const readAt = sessions.reduce((latest, session) => {
        const stamp = new Date(
          session.readAt?.[group.id] ?? "1970-01-01T00:00:00.000Z",
        ).getTime();
        return Number.isFinite(stamp) ? Math.max(latest, stamp) : latest;
      }, 0);
      const messages = await getMessages(group.id);
      total += messages.filter(
        (message) =>
          message.sender !== name &&
          new Date(message.createdAt).getTime() > readAt,
      ).length;
    }
    const calls =
      ((await kv.get(dmCallsKey(group.id))) as DmCall[] | undefined) ?? [];
    total += directCallAttentionFor(calls, name, now);
  }
  return total;
}

async function sendPushNotifications(
  groupId: string,
  sender: string,
  text: string,
  hasAttachment = false,
  options: PushNotificationOptions = {},
) {
  const devices = (await getPushDevices(groupId)).filter(
    (device) =>
      device.name !== sender &&
      (!options.recipientNames || options.recipientNames.has(device.name)) &&
      (!options.endpoint || device.endpoint === options.endpoint),
  );
  if (!devices.length) return { notifiedCount: 0, deviceCount: 0, badgeCount: 0 };
  const hourInJapan = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Tokyo",
      hour: "numeric",
      hour12: false,
    }).format(new Date()),
  );
  const activeDevices = devices.filter(
    (device) =>
      options.bypassQuietHours ||
      !device.quietHours ||
      (hourInJapan >= 8 && hourInJapan < 20),
  );
  if (!activeDevices.length) {
    return { notifiedCount: 0, deviceCount: 0, badgeCount: 0 };
  }
  const group = (await getGroups()).find((item) => item.id === groupId);
  const vapidKeys = await getVapidKeys();
  const webPush = await getWebPush();
  webPush.setVapidDetails(
    "mailto:notifications@ron-ai-systems.com",
    vapidKeys.publicKey,
    vapidKeys.privateKey,
  );
  const expired = new Set<string>();
  const notifiedNames = new Set<string>();
  const badgeCounts = new Map<string, number>();
  let sentBadgeCount = 0;
  await Promise.all(
    activeDevices.map(async (device) => {
      const body = options.fixedBody
        ? options.body ?? ""
        : device.preview
        ? options.body ??
          (hasAttachment
            ? `${sender}さんからファイルが届きました。`
            : `${sender}さん: ${text}`)
        : options.body
          ? "みんなの遊びへのお誘いが届きました。"
          : "新しいメッセージが届きました。";
      let badgeCount: number | undefined;
      if (device.appBadge) {
        try {
          if (!badgeCounts.has(device.name)) {
            badgeCounts.set(device.name, await badgeCountForName(device.name));
          }
          badgeCount = Math.max(
            badgeCounts.get(device.name) ?? 0,
            options.badgeFloor ?? 0,
          );
        } catch {
          console.warn("Badge count could not be calculated");
        }
      }
      try {
        await webPush.sendNotification(
          {
            endpoint: device.endpoint,
            expirationTime: device.expirationTime,
            keys: device.keys,
          },
          JSON.stringify({
            title:
              options.title ?? group?.name ?? "茶話会・みんなで脳活",
            body,
            tag: options.tag ?? `group-${groupId}`,
            url: "./",
            appBadge: device.appBadge,
            badgeCount,
            eventAt: options.eventAt ?? Date.now(),
          }),
          options.ttlSeconds
            ? {
                TTL: options.ttlSeconds,
                urgency: options.urgent ? "high" : "normal",
              }
            : undefined,
        );
        notifiedNames.add(device.name);
        if (badgeCount !== undefined) sentBadgeCount = badgeCount;
      } catch (reason) {
        const statusCode =
          typeof reason === "object" &&
          reason !== null &&
          "statusCode" in reason
            ? Number(reason.statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expired.add(device.endpoint);
        } else {
          console.warn("Push notification could not be delivered");
        }
      }
    }),
  );
  if (expired.size) {
    const stored = await getPushDevices(groupId);
    await kv.set(
      dataKey(groupId, "push-devices"),
      stored.filter((device) => !expired.has(device.endpoint)),
    );
  }
  return {
    notifiedCount: notifiedNames.size,
    deviceCount: activeDevices.length - expired.size,
    badgeCount: sentBadgeCount,
  };
}

async function getGroupWithImage(group: Group): Promise<Group> {
  if (!group.image?.path) return group;
  const refreshBefore = Date.now() + 60 * 60 * 1000;
  if (
    group.image.signedUrl &&
    group.image.signedUntil &&
    new Date(group.image.signedUntil).getTime() > refreshBefore
  ) {
    return group;
  }
  await ensureMediaBucket();
  const { data, error } = await supabase()
    .storage.from(mediaBucket)
    .createSignedUrl(group.image.path, 24 * 60 * 60);
  if (error || !data?.signedUrl) return group;
  const next = {
    ...group,
    image: {
      ...group.image,
      signedUrl: data.signedUrl,
      signedUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    },
  };
  await updateGroup(group.id, { image: next.image });
  return next;
}

function sessionGroupIds(session: Session): string[] {
  return session.groupIds?.length ? session.groupIds : [defaultGroupId];
}

async function requestedGroupId(
  header: string | undefined,
  session: Session,
): Promise<string | null> {
  const groupId = header || sessionGroupIds(session)[0];
  if (!sessionGroupIds(session).includes(groupId)) {
    console.warn("requestedGroupId: group not in session", groupId, session.name);
    return null;
  }
  if (!(await getGroups()).some((group) => group.id === groupId)) {
    console.warn("requestedGroupId: group not found", groupId);
    return null;
  }
  const members = await getMembers(groupId);
  if (!members.some((member) => member.name === session.name)) {
    console.warn(
      "requestedGroupId: not a member",
      groupId,
      JSON.stringify(session.name),
      JSON.stringify(members.map((member) => member.name)),
    );
    return null;
  }
  return groupId;
}

async function groupWithAdmin(groupId: string, name: string): Promise<Group | null> {
  const group = (await getGroups()).find((item) => item.id === groupId);
  if (!group) return null;
  if (!group.adminNames?.length || !group.createdBy) {
    return (
      (await updateGroup(groupId, {
        adminNames: group.adminNames?.length ? group.adminNames : [name],
        createdBy: group.createdBy ?? name,
      })) ?? null
    );
  }
  return group;
}

function isGroupAdmin(group: Group, name: string): boolean {
  return group.adminNames?.includes(name) ?? false;
}

async function getMessages(groupId: string): Promise<Message[]> {
  const key = dataKey(groupId, "messages");
  const messages = (await kv.get(key)) as Message[] | undefined;
  if (messages) return messages;
  const seed = groupId === defaultGroupId ? initialMessages : [];
  await kv.set(key, seed);
  return seed;
}

async function deleteMediaPaths(paths: string[]): Promise<boolean> {
  if (!paths.length) return true;
  try {
    await ensureMediaBucket();
    await supabase().storage.from(mediaBucket).remove(paths);
    return true;
  } catch {
    console.warn("Expired media cleanup could not be completed");
    return false;
  }
}

async function storeMessages(groupId: string, messages: Message[]) {
  const retained = messages.slice(-messageLimit);
  const removed = messages.slice(0, Math.max(0, messages.length - messageLimit));
  const mediaPaths = removed.flatMap((message) =>
    message.attachment?.path ? [message.attachment.path] : [],
  );
  const mediaDeleted = await deleteMediaPaths(mediaPaths);
  await kv.set(
    dataKey(groupId, "messages"),
    mediaDeleted ? retained : messages,
  );
}

async function cleanupGroupMessages(groupId: string, now: number) {
  const messages = await getMessages(groupId);
  const retainedByAge = messages.filter((message) => {
    const createdAt = new Date(message.createdAt).getTime();
    if (!Number.isFinite(createdAt)) return true;
    const retention =
      message.kind === "system" || message.attachment
        ? shortRetentionMs
        : messageRetentionMs;
    return now - createdAt < retention;
  });
  const retained = retainedByAge.slice(-messageLimit);
  const retainedIds = new Set(retained.map((message) => message.id));
  const removed = messages.filter((message) => !retainedIds.has(message.id));
  const mediaPaths = removed.flatMap((message) =>
    message.attachment?.path ? [message.attachment.path] : [],
  );
  if (!(await deleteMediaPaths(mediaPaths))) return { messages: 0, media: 0 };
  if (removed.length) {
    await kv.set(dataKey(groupId, "messages"), retained);
  }
  return { messages: removed.length, media: mediaPaths.length };
}

async function runRetentionCleanup(force = false) {
  const now = Date.now();
  const lastCleanup =
    ((await kv.get(retentionCleanupKey)) as number | undefined) ?? 0;
  if (!force && now - lastCleanup < dayMs) {
    return { skipped: true, messages: 0, media: 0 };
  }
  let deletedMessages = 0;
  let deletedMedia = 0;
  for (const group of await getGroups()) {
    const deleted = await cleanupGroupMessages(group.id, now);
    deletedMessages += deleted.messages;
    deletedMedia += deleted.media;
  }
  await kv.set(retentionCleanupKey, now);
  return {
    skipped: false,
    messages: deletedMessages,
    media: deletedMedia,
  };
}

async function getMessagesWithMedia(
  groupId: string,
  sourceMessages?: Message[],
): Promise<Message[]> {
  const messages = sourceMessages ?? (await getMessages(groupId));
  const refreshBefore = Date.now() + 60 * 60 * 1000;
  const isStale = (message: Message) =>
    Boolean(message.attachment) &&
    (!message.attachment!.signedUntil ||
      new Date(message.attachment!.signedUntil).getTime() < refreshBefore);
  if (!messages.some(isStale)) return messages;

  await ensureMediaBucket();
  const client = supabase();
  const refreshed = new Map<string, Message>();
  const next = await Promise.all(
    messages.map(async (message) => {
      if (!message.attachment || !isStale(message)) return message;
      const { data, error } = await client.storage
        .from(mediaBucket)
        .createSignedUrl(message.attachment.path, 24 * 60 * 60);
      if (error || !data?.signedUrl) return message;
      const updated = {
        ...message,
        attachment: {
          ...message.attachment,
          signedUrl: data.signedUrl,
          signedUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        },
      };
      refreshed.set(message.id, updated);
      return updated;
    }),
  );
  if (refreshed.size) {
    // 更新後のURLを保存しないと、ポーリングのたびにURLが変わって動画が再読み込みされる
    const stored = sourceMessages ? await getMessages(groupId) : next;
    await kv.set(
      dataKey(groupId, "messages"),
      stored.map((message) => refreshed.get(message.id) ?? message),
    );
  }
  return next;
}

async function getMembers(groupId: string): Promise<Member[]> {
  const key = dataKey(groupId, "members");
  const stored = (await kv.get(key)) as Member[] | undefined;
  if (stored) return stored;
  const now = new Date().toISOString();
  const members: Member[] =
    groupId === defaultGroupId
      ? ["さくら", "奈々", "大輔"].map((name) => ({
          name,
          joinedAt: now,
          lastSeenAt: now,
          avatar: avatarFor(name),
        }))
      : [];
  await kv.set(key, members);
  return members;
}

async function touchMember(groupId: string, name: string): Promise<Member[]> {
  const members = await getMembers(groupId);
  const now = new Date().toISOString();
  const existing = members.find((member) => member.name === name);
  const next = existing
    ? members.map((member) =>
        member.name === name ? { ...member, lastSeenAt: now } : member,
      )
    : [
        ...members,
        { name, joinedAt: now, lastSeenAt: now, avatar: avatarFor(name) },
      ];
  await kv.set(dataKey(groupId, "members"), next);
  return next;
}

async function getMembersWithImages(groupId: string): Promise<Member[]> {
  const members = await getMembers(groupId);
  if (!members.some((member) => member.avatarImage?.path)) return members;
  await ensureMediaBucket();
  const client = supabase();
  const refreshBefore = Date.now() + 60 * 60 * 1000;
  const next = await Promise.all(
    members.map(async (member) => {
      if (
        !member.avatarImage?.path ||
        (member.avatarImage.signedUrl &&
          member.avatarImage.signedUntil &&
          new Date(member.avatarImage.signedUntil).getTime() > refreshBefore)
      ) {
        return member;
      }
      const { data, error } = await client.storage
        .from(mediaBucket)
        .createSignedUrl(member.avatarImage.path, 24 * 60 * 60);
      if (error || !data?.signedUrl) return member;
      return {
        ...member,
        avatarImage: {
          ...member.avatarImage,
          signedUrl: data.signedUrl,
          signedUntil: new Date(
            Date.now() + 24 * 60 * 60 * 1000,
          ).toISOString(),
        },
      };
    }),
  );
  await kv.set(dataKey(groupId, "members"), next);
  return next;
}

function avatarFor(name: string): Message["avatar"] {
  const colors: Message["avatar"][] = ["mint", "peach", "sand"];
  const total = Array.from(name).reduce(
    (sum, character) => sum + (character.codePointAt(0) || 0),
    0,
  );
  return colors[total % colors.length];
}

function parseReplies(raw: unknown): string[] {
  if (typeof raw !== "string") return [];

  const parseObject = (value: string) => {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed?.replies) ? parsed.replies : [];
    } catch {
      return [];
    }
  };

  let replies = parseObject(raw);
  if (!replies.length) {
    const objectMatch = raw.match(/\{[\s\S]*\}/);
    if (objectMatch) replies = parseObject(objectMatch[0]);
  }
  if (!replies.length) {
    replies = raw
      .replace(/```(?:json)?/gi, "")
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
          .replace(/^["']|["']$/g, "")
          .trim(),
      )
      .filter(
        (line) =>
          line.length > 0 &&
          line.length <= 40 &&
          !/^here (?:is|are)/i.test(line) &&
          !/^(?:replies|reply|json)\s*:/i.test(line),
      );
  }

  return replies
    .filter((reply: unknown) => typeof reply === "string")
    .map((reply: string) => reply.trim().slice(0, 40))
    .filter(Boolean)
    .slice(0, 2);
}

async function getBrainRounds(groupId: string): Promise<BrainRound[]> {
  return (
    (await kv.get(
      dataKey(groupId, "brain-rounds"),
    )) as BrainRound[] | undefined ?? []
  )
}

function hasValidBrainQuestions(round: BrainRound): boolean {
  return (
    round.schemaVersion === 3 &&
    round.questions.length === 5 &&
    round.questions.every(
      (question) =>
        Array.isArray(question.choices) &&
        question.choices.length === 3 &&
        question.choices.every(
          (choice) => typeof choice === "string" && choice.trim().length > 0,
        ) &&
        Number.isInteger(question.correctIndex) &&
        question.correctIndex >= 0 &&
        question.correctIndex < 3,
    )
  )
}

function todayInJapan(value = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value)
}

async function getGroupActivities(groupId: string): Promise<GroupActivity[]> {
  return (
    (await kv.get(
      dataKey(groupId, "activities"),
    )) as GroupActivity[] | undefined ?? []
  )
}

function normalizeJapaneseWord(value: string): string {
  return value
    .trim()
    .replace(/[、。・\s！？!?]/g, "")
    .replace(/[ァ-ヶ]/g, (character) =>
      String.fromCharCode(character.charCodeAt(0) - 0x60),
    )
    .replace(/[ゃゅょぁぃぅぇぉっ]/g, (character) => {
      const map: Record<string, string> = {
        ゃ: "や",
        ゅ: "ゆ",
        ょ: "よ",
        ぁ: "あ",
        ぃ: "い",
        ぅ: "う",
        ぇ: "え",
        ぉ: "お",
        っ: "つ",
      }
      return map[character] ?? character
    })
}

function lastShiritoriCharacter(value: string): string {
  const normalized = normalizeJapaneseWord(value)
  if (normalized.endsWith("ー") && normalized.length > 1) {
    return normalized.at(-2) ?? ""
  }
  return normalized.at(-1) ?? ""
}

function normalizeAssociationWord(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, "")
    .toLocaleLowerCase("ja")
}

function parseBrainQuestions(raw: unknown): BrainQuestion[] {
  if (typeof raw !== "string") return []
  try {
    const match = raw.match(/\{[\s\S]*\}/)
    const parsed = JSON.parse(match?.[0] ?? raw)
    if (!Array.isArray(parsed.questions)) return []
    return parsed.questions
      .filter(
        (question: Partial<BrainQuestion>) =>
          [
            "ことば",
            "計算",
            "注意",
            "暮らし",
            "図形",
            "歴史",
            "間違い探し",
            "一般常識",
            "防災",
            "健康",
            "医療",
            "防犯",
            "交通",
          ].includes(question.category ?? "") &&
          typeof question.prompt === "string" &&
          question.prompt.length >= 4 &&
          question.prompt.length <= 100 &&
          Array.isArray(question.choices) &&
          question.choices.length === 3 &&
          question.choices.every(
            (choice) => typeof choice === "string" && choice.length <= 40,
          ) &&
          Number.isInteger(question.correctIndex) &&
          Number(question.correctIndex) >= 0 &&
          Number(question.correctIndex) <= 2 &&
          typeof question.explanation === "string",
      )
      .slice(0, 5)
      .map((question: BrainQuestion) => ({
        ...question,
        id: crypto.randomUUID(),
        prompt: question.prompt.trim(),
        choices: question.choices.map((choice) => choice.trim()),
        explanation: question.explanation.trim().slice(0, 100),
      }))
  } catch {
    return []
  }
}

function fallbackBrainQuestions(
  usedPrompts: Set<string>,
  difficulty: BrainDifficulty,
  roundIndex = Math.floor(usedPrompts.size / 5),
): BrainQuestion[] {
  const playIndex = roundIndex
  const ranges = {
    easy: { first: 12, firstRange: 24, second: 4, secondRange: 15 },
    normal: { first: 25, firstRange: 45, second: 12, secondRange: 30 },
    challenge: { first: 6, firstRange: 7, second: 4, secondRange: 6 },
  }
  const range = ranges[difficulty]
  const firstStride = difficulty === "challenge" ? 3 : 7
  const secondStride = difficulty === "challenge" ? 5 : 11
  const first =
    range.first + ((playIndex * firstStride + 3) % range.firstRange)
  const second =
    range.second + ((playIndex * secondStride + 2) % range.secondRange)
  const total =
    difficulty === "challenge"
      ? first * second + first
      : difficulty === "normal"
        ? first + second - 10
        : first + second
  const difference =
    difficulty === "challenge" ? first : difficulty === "normal" ? 5 : 3
  const rawChoices = [
    total,
    total + difference,
    Math.max(1, total - difference),
  ]
  const choices = rawChoices
    .map((value) => ({ value: String(value), order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map((item) => item.value)
  const calculation: BrainQuestion = {
    id: crypto.randomUUID(),
    category: "計算",
    prompt:
      difficulty === "challenge"
        ? `${first} × ${second} + ${first} はいくつですか？`
        : difficulty === "normal"
          ? `${first} + ${second} - 10 はいくつですか？`
          : `${first} + ${second} はいくつですか？`,
    choices,
    correctIndex: choices.indexOf(String(total)),
    explanation:
      difficulty === "challenge"
        ? `${first}×${second}を計算し、さらに${first}を足すと${total}です。`
        : difficulty === "normal"
          ? `${first}と${second}を足して10を引くと${total}です。`
          : `${first}に${second}を足すと${total}です。`,
  }
  const shape = createShapeQuestion(difficulty, playIndex)
  const historyQuestions = brainQuestionBank[difficulty].filter(
    (question) => question.category === "歴史",
  )
  const selected =
    difficulty === "easy"
      ? createEasyAttentionQuestion(playIndex)
      : playIndex % 2 === 0
      ? createDifferenceQuestion(difficulty, Math.floor(playIndex / 2))
      : historyQuestions.length
        ? historyQuestions[Math.floor(playIndex / 2) % historyQuestions.length]
        : brainQuestionBank[difficulty][
            playIndex % brainQuestionBank[difficulty].length
          ]
  const varied = [{ ...selected, id: crypto.randomUUID() }]
  const safetyQuestions = [
    safetyBrainQuestionBank[(playIndex * 2) % safetyBrainQuestionBank.length],
    safetyBrainQuestionBank[(playIndex * 2 + 5) % safetyBrainQuestionBank.length],
  ].map((question) => ({ ...question, id: crypto.randomUUID() }))
  return difficulty === "easy"
    ? [calculation, shape, ...varied, ...safetyQuestions]
    : [...varied, calculation, shape, ...safetyQuestions]
}

async function generateBrainQuestions(
  usedPrompts: Set<string>,
  difficulty: BrainDifficulty,
  roundIndex: number,
): Promise<{
  questions: BrainQuestion[];
  source: "gemini" | "fallback";
}> {
  const apiKey = Deno.env.get("GEMINI_API_KEY")
  const useAi = Deno.env.get("BRAIN_USE_AI") === "true"
  if (!apiKey || !useAi) {
    return {
      questions: includeAddedBrainQuestion(
        fallbackBrainQuestions(usedPrompts, difficulty, roundIndex),
        difficulty,
        roundIndex,
        usedPrompts,
      ),
      source: "fallback",
    }
  }

  const recent = [...usedPrompts].slice(-50)
  const difficultyInstruction = {
    easy:
      "やさしい：答えがすぐ見えすぎない身近な題材を使い、2桁と1桁の計算や簡単な順序問題を含めてください。",
    normal:
      "ふつう：加減算を組み合わせた二段階計算、規則性、日本史の基礎、よく見比べる文字の間違い探しなど、少し考えごたえのある内容にしてください。",
    challenge:
      "チャレンジ：複合計算、時代や出来事の順序を問う日本史、長い文字列の間違い探し、複数条件を使う注意問題など、十分に考えごたえのある内容にしてください。",
  }[difficulty]
  const requestBody = {
    systemInstruction: {
      parts: [
        {
          text: "高齢者を含む大人が楽しく取り組める脳活クイズを作ります。医療効果や能力を判定する表現、なぞなぞ、ひっかけ、極端に専門的な知識、暗い話題、絵文字は避けてください。歴史は一般的な日本史の人物・時代・出来事から出題してください。間違い探しは画像を使わず、見本と文字列を見比べて一文字の違いを探す形式にしてください。日本語は短く明快にし、必ず正解が一つだけの3択にしてください。",
        },
      ],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
          text: `5問を作成してください。難しさは「${difficultyInstruction}」です。必ず1問は「図形」にし、2問は「一般常識・防災・健康・医療・防犯・交通」から異なる題材を選んでください。オレオレ詐欺、災害時の行動、病気の緊急症状、受診や薬の相談、交通ルールなど、日常の注意喚起に役立つ内容を含めてください。治療効果を断定せず、受診や相談を促す内容にしてください。残り2問は、ことば・計算・注意・暮らし・歴史・間違い探しから混ぜてください。次の問題文とは重複させないでください。\n${recent.join("\n") || "（まだありません）"}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.9,
      maxOutputTokens: 2048,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          questions: {
            type: "ARRAY",
            minItems: 5,
            maxItems: 5,
            items: {
              type: "OBJECT",
              properties: {
                category: {
                  type: "STRING",
                  enum: [
                    "ことば",
                    "計算",
                    "注意",
                    "暮らし",
                    "図形",
                    "歴史",
                    "間違い探し",
                    "一般常識",
                    "防災",
                    "健康",
                    "医療",
                    "防犯",
                    "交通",
                  ],
                },
                prompt: { type: "STRING" },
                choices: {
                  type: "ARRAY",
                  minItems: 3,
                  maxItems: 3,
                  items: { type: "STRING" },
                },
                correctIndex: { type: "INTEGER" },
                explanation: { type: "STRING" },
              },
              required: [
                "category",
                "prompt",
                "choices",
                "correctIndex",
                "explanation",
              ],
            },
          },
        },
        required: ["questions"],
      },
    },
  }

  try {
    const asModelName = (name: string) =>
      name.startsWith("models/") ? name : `models/${name}`
    const candidates = [
      ...new Set([
        asModelName(Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash"),
        "models/gemini-2.5-flash",
        "models/gemini-2.5-flash-lite",
        "models/gemini-2.0-flash",
      ]),
    ].slice(0, 4)

    for (const model of candidates) {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            ...requestBody,
            generationConfig: {
              ...requestBody.generationConfig,
              ...(/gemini-2\.5/.test(model)
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : {}),
            },
          }),
        },
      )
      if (!response.ok) continue
      const result = await response.json()
      const questions = parseBrainQuestions(
        result?.candidates?.[0]?.content?.parts?.[0]?.text,
      )
      if (
        questions.length === 5 &&
        questions.some((question) => question.category === "図形") &&
        questions.filter((question) =>
          ["一般常識", "防災", "健康", "医療", "防犯", "交通"].includes(
            question.category,
          ),
        ).length >= 2 &&
        questions.every((question) => !usedPrompts.has(question.prompt))
      ) {
        const orderedQuestions =
          difficulty === "easy"
            ? questions
            : [...questions].sort((a, b) => {
                const aAdvanced =
                  a.category === "歴史" || a.category === "間違い探し"
                const bAdvanced =
                  b.category === "歴史" || b.category === "間違い探し"
                return Number(bAdvanced) - Number(aAdvanced)
              })
        return {
          questions: includeAddedBrainQuestion(
            orderedQuestions,
            difficulty,
            roundIndex,
            usedPrompts,
          ),
          source: "gemini",
        }
      }
    }
  } catch {
    console.warn("Gemini unavailable; using fallback brain questions")
  }
  return {
    questions: includeAddedBrainQuestion(
      fallbackBrainQuestions(usedPrompts, difficulty, roundIndex),
      difficulty,
      roundIndex,
      usedPrompts,
    ),
    source: "fallback",
  }
}

type BrainDraft = {
  questions: BrainQuestion[]
  source: "gemini"
  createdAt: string
}

function brainDraftOwner(mode: BrainRound["mode"], name: string) {
  return mode === "group" ? "shared" : name
}

function brainDraftKey(
  groupId: string,
  mode: BrainRound["mode"],
  difficulty: BrainDifficulty,
  owner: string,
) {
  return dataKey(groupId, `brain-draft:${mode}:${difficulty}:${owner}`)
}

function continueAfterResponse(work: Promise<unknown>) {
  const runtime = (globalThis as {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void }
  }).EdgeRuntime
  const guarded = work.catch((reason) => {
    console.warn("brain prepare failed", String(reason).slice(0, 200))
  })
  if (runtime?.waitUntil) runtime.waitUntil(guarded)
}

function todayBrainPrompts(rounds: BrainRound[]) {
  const today = todayInJapan()
  return new Set(
    rounds
      .filter((round) => todayInJapan(new Date(round.createdAt)) === today)
      .flatMap((round) => round.questions.map((question) => question.prompt)),
  )
}

function draftIsUsable(draft: BrainDraft | undefined, usedPrompts: Set<string>) {
  if (!draft || draft.source !== "gemini" || !Array.isArray(draft.questions)) {
    return false
  }
  if (Date.now() - new Date(draft.createdAt).getTime() > 12 * 60 * 60 * 1000) {
    return false
  }
  return (
    draft.questions.length === 5 &&
    draft.questions.every(
      (question) =>
        question.prompt &&
        !usedPrompts.has(question.prompt) &&
        Array.isArray(question.choices) &&
        question.choices.length === 3,
    )
  )
}

async function prepareBrainDraft(
  groupId: string,
  mode: BrainRound["mode"],
  difficulty: BrainDifficulty,
  owner: string,
) {
  if (Deno.env.get("BRAIN_USE_AI") !== "true" || !Deno.env.get("GEMINI_API_KEY")) {
    return
  }
  const key = brainDraftKey(groupId, mode, difficulty, owner)
  const lockKey = `${key}:lock`
  const rounds = await getBrainRounds(groupId)
  const usedPrompts = todayBrainPrompts(rounds)
  const existing = (await kv.get(key)) as BrainDraft | undefined
  if (draftIsUsable(existing, usedPrompts)) return
  const lock = (await kv.get(lockKey)) as { startedAt?: number } | undefined
  if (lock?.startedAt && Date.now() - lock.startedAt < 90_000) return
  await kv.set(lockKey, { startedAt: Date.now() })
  try {
    const generated = await generateBrainQuestions(
      usedPrompts,
      difficulty,
      rounds.length,
    )
    if (generated.source !== "gemini") return
    const draft: BrainDraft = {
      questions: generated.questions,
      source: "gemini",
      createdAt: new Date().toISOString(),
    }
    await kv.set(key, draft)
  } finally {
    await kv.del(lockKey).catch(() => undefined)
  }
}

function publicRound(round: BrainRound, name: string) {
  return {
    id: round.id,
    schemaVersion: round.schemaVersion,
    mode: round.mode,
    difficulty: round.difficulty ?? "normal",
    createdAt: round.createdAt,
    createdBy: round.createdBy,
    status: round.status,
    answered: Boolean(round.responses[name]),
    questions: round.questions.map(
      ({
        correctIndex: _correctIndex,
        explanation: _explanation,
        ...question
      }) => question,
    ),
  }
}

app.get(`${root}/health`, (c) =>
  c.json({ status: "ok", version: 38, service: "sawakai" }),
);

app.post(`${root}/maintenance/cleanup`, async (c) => {
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const authorization = c.req.header("Authorization") ?? "";
  if (!serviceRoleKey || authorization !== `Bearer ${serviceRoleKey}`) {
    return c.json({ error: "この操作は許可されていません。" }, 403);
  }
  return c.json(await runRetentionCleanup(true));
});

app.post(`${root}/join`, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const code =
    typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";

  const group = (await getGroups()).find(
    (candidate) => candidate.inviteCode.toLowerCase() === code.toLowerCase(),
  );
  if (!group) {
    return c.json({ error: "招待コードが違います。" }, 403);
  }
  if (!name || name.length > 12) {
    return c.json({ error: "表示名は1〜12文字で入力してください。" }, 400);
  }
  // 管理者のお名前で一般参加の入口から入れないようにする（再入室コードで戻る）。
  if (
    group.adminNames?.includes(name) &&
    (await kv.get(returnCodeKey(group.id)))
  ) {
    return c.json(
      {
        error:
          "このお名前は管理者が使っています。管理者の方は「管理者として戻る」から入ってください。管理者ではない方は、別のお名前で参加してください。",
      },
      403,
    );
  }

  const token = crypto.randomUUID();
  await kv.set(`sawakai:session:${token}`, {
    name,
    expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 30,
    groupIds: [group.id],
  });
  await touchMember(group.id, name);
  return c.json({ token, user: { name }, activeGroupId: group.id });
});

app.post(`${root}/profile/image`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "参加者画像を選んでください。" }, 400);
  }
  if (!["image/webp", "image/jpeg", "image/png"].includes(file.type)) {
    return c.json({ error: "JPEG、PNG、WebP画像を選んでください。" }, 415);
  }
  if (file.size > 2 * 1024 * 1024) {
    return c.json({ error: "参加者画像は2MB以下にしてください。" }, 413);
  }
  await ensureMediaBucket();
  const extension =
    file.type === "image/webp" ? "webp" : file.type === "image/png" ? "png" : "jpg";
  const path = `${groupId}/profiles/${crypto.randomUUID()}.${extension}`;
  const client = supabase();
  const { error: uploadError } = await client.storage
    .from(mediaBucket)
    .upload(path, await file.arrayBuffer(), {
      contentType: file.type,
      cacheControl: "86400",
      upsert: false,
    });
  if (uploadError) {
    return c.json({ error: "参加者画像を保存できませんでした。" }, 502);
  }
  const members = await getMembers(groupId);
  const previous = members.find((member) => member.name === session.name);
  const { data: signed } = await client.storage
    .from(mediaBucket)
    .createSignedUrl(path, 24 * 60 * 60);
  const imageUrl = signed?.signedUrl;
  const next = members.map((member) =>
    member.name === session.name
      ? {
          ...member,
          avatarImage: {
            path,
            signedUrl: imageUrl,
            signedUntil: new Date(
              Date.now() + 24 * 60 * 60 * 1000,
            ).toISOString(),
          },
        }
      : member,
  );
  await kv.set(dataKey(groupId, "members"), next);
  if (previous?.avatarImage?.path) {
    await client.storage.from(mediaBucket).remove([previous.avatarImage.path]);
  }
  return c.json({ imageUrl });
});

app.post(`${root}/profile/image/delete`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const members = await getMembers(groupId);
  const member = members.find((item) => item.name === session.name);
  await kv.set(
    dataKey(groupId, "members"),
    members.map((item) =>
      item.name === session.name ? { ...item, avatarImage: undefined } : item,
    ),
  );
  if (member?.avatarImage?.path) {
    await ensureMediaBucket();
    await supabase().storage.from(mediaBucket).remove([member.avatarImage.path]);
  }
  return c.json({ deleted: true });
});

app.get(`${root}/messages`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  await runRetentionCleanup().catch(() =>
    console.warn("Scheduled retention cleanup could not be completed"),
  );
  const allMessages = await getMessages(groupId);
  const requestedLimit = Number(c.req.query("limit") ?? 30);
  const limit = Number.isInteger(requestedLimit)
    ? Math.min(50, Math.max(1, requestedLimit))
    : 30;
  const before = c.req.query("before");
  const beforeIndex = before
    ? allMessages.findIndex((message) => message.id === before)
    : allMessages.length;
  const endIndex = beforeIndex >= 0 ? beforeIndex : allMessages.length;
  const startIndex = Math.max(0, endIndex - limit);
  const page = allMessages.slice(startIndex, endIndex);
  const member = (await getMembersWithImages(groupId)).find(
    (item) => item.name === session.name,
  );
  return c.json({
    messages: await getMessagesWithMedia(groupId, page),
    hasMore: startIndex > 0,
    nextCursor: page.at(0)?.id ?? null,
    user: { name: session.name, imageUrl: member?.avatarImage?.signedUrl },
  });
});

app.get(`${root}/group`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const storedGroup = await groupWithAdmin(groupId, session.name);
  const group = storedGroup ? await getGroupWithImage(storedGroup) : null;
  if (!group) return c.json({ error: "グループが見つかりません。" }, 404);
  await touchMember(groupId, session.name);
  const members = await getMembersWithImages(groupId);
  const callStatuses = await getGroupCallStatuses(groupId, members);
  const attendance = await readAttendance(groupId);
  const attendanceNow = Date.now();
  return c.json({
    id: group.id,
    name: group.name,
    imageUrl: group.image?.signedUrl,
    inviteCode: group.inviteCode,
    adminReturnCode: isGroupAdmin(group, session.name)
      ? displayReturnCode(await ensureReturnCode(groupId))
      : undefined,
    isAdmin: isGroupAdmin(group, session.name),
    canDelete: isGroupAdmin(group, session.name),
    members: members.map((member) => ({
      name: member.name,
      joinedAt: member.joinedAt,
      lastSeenAt: member.lastSeenAt,
      participation: attendanceParticipation(
        attendance[member.name],
        attendanceNow,
      ),
      callStatus: callStatuses.get(member.name) ?? "offline",
      avatar: member.avatar,
      imageUrl: member.avatarImage?.signedUrl,
      isAdmin: isGroupAdmin(group, member.name),
    })),
  });
});

app.post(`${root}/group/attendance`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const members = await getMembers(groupId);
  if (!members.some((member) => member.name === session.name)) {
    return c.json({ error: "参加者が見つかりません。" }, 404);
  }
  const attendance = await readAttendance(groupId);
  attendance[session.name] = Date.now();
  await kv.set(attendanceKey(groupId), attendance);
  return c.json({ ok: true });
});

app.post(`${root}/group/image`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }
  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "茶話会画像を選んでください。" }, 400);
  }
  if (!["image/webp", "image/jpeg", "image/png"].includes(file.type)) {
    return c.json({ error: "JPEG、PNG、WebP画像を選んでください。" }, 415);
  }
  if (file.size > 2 * 1024 * 1024) {
    return c.json({ error: "茶話会画像は2MB以下にしてください。" }, 413);
  }
  await ensureMediaBucket();
  const extension =
    file.type === "image/webp" ? "webp" : file.type === "image/png" ? "png" : "jpg";
  const path = `${groupId}/group/${crypto.randomUUID()}.${extension}`;
  const client = supabase();
  const { error: uploadError } = await client.storage
    .from(mediaBucket)
    .upload(path, await file.arrayBuffer(), {
      contentType: file.type,
      cacheControl: "86400",
      upsert: false,
    });
  if (uploadError) {
    return c.json({ error: "茶話会画像を保存できませんでした。" }, 502);
  }
  const { data: signed } = await client.storage
    .from(mediaBucket)
    .createSignedUrl(path, 24 * 60 * 60);
  const imageUrl = signed?.signedUrl;
  await updateGroup(groupId, {
    image: {
      path,
      signedUrl: imageUrl,
      signedUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    },
  });
  if (group.image?.path) {
    await client.storage.from(mediaBucket).remove([group.image.path]);
  }
  return c.json({ imageUrl });
});

app.post(`${root}/group/image/delete`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }
  await updateGroup(groupId, { image: undefined });
  if (group.image?.path) {
    await ensureMediaBucket();
    await supabase().storage.from(mediaBucket).remove([group.image.path]);
  }
  return c.json({ deleted: true });
});

app.post(`${root}/group/name`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 20) {
    return c.json({ error: "グループ名は1〜20文字で入力してください。" }, 400);
  }
  const group = await groupWithAdmin(groupId, session.name);
  if (!group) return c.json({ error: "グループが見つかりません。" }, 404);
  if (!isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }
  const previousName = group.name;
  await updateGroup(groupId, { name });
  const message: Message = {
    id: crypto.randomUUID(),
    sender: session.name,
    text: `${session.name}さんがグループ名を「${name}」に変更しました。`,
    createdAt: new Date().toISOString(),
    avatar: avatarFor(session.name),
    kind: "system",
    groupName: name,
  };
  if (previousName !== name) {
    await storeMessages(groupId, [
      ...(await getMessages(groupId)),
      message,
    ]);
  }
  return c.json({ name, message: previousName !== name ? message : null });
});

app.post(`${root}/group/invite-code`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }

  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const nextCode = Array.from(bytes)
    .map((value) => alphabet[value % alphabet.length])
    .join("");
  await updateGroup(groupId, { inviteCode: nextCode });
  return c.json({ inviteCode: nextCode });
});

app.post(`${root}/group/members/participation`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const participation = body.participation;
  if (
    participation !== "participating" &&
    participation !== "not_participating"
  ) {
    return c.json({ error: "参加状況を選択してください。" }, 400);
  }

  const members = await getMembers(groupId);
  if (!members.some((member) => member.name === session.name)) {
    return c.json({ error: "参加者が見つかりません。" }, 404);
  }
  const next = members.map((member) =>
    member.name === session.name ? { ...member, participation } : member,
  );
  await kv.set(dataKey(groupId, "members"), next);
  return c.json({ participation });
});

app.post(`${root}/group/members/role`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const memberName = typeof body.name === "string" ? body.name.trim() : "";
  const makeAdmin = body.isAdmin === true;
  const members = await getMembers(groupId);
  if (!members.some((member) => member.name === memberName)) {
    return c.json({ error: "参加者が見つかりません。" }, 404);
  }
  const admins = group.adminNames ?? [];
  if (!makeAdmin && admins.includes(memberName) && admins.length === 1) {
    return c.json({ error: "最後の管理者は解除できません。" }, 400);
  }
  const nextAdmins = makeAdmin
    ? [...new Set([...admins, memberName])]
    : admins.filter((name) => name !== memberName);
  await updateGroup(groupId, { adminNames: nextAdmins });
  const message: Message = {
    id: crypto.randomUUID(),
    sender: session.name,
    text: makeAdmin
      ? `${memberName}さんが管理者になりました。`
      : `${memberName}さんが管理者ではなくなりました。`,
    createdAt: new Date().toISOString(),
    avatar: avatarFor(session.name),
    kind: "system",
  };
  await storeMessages(groupId, [...(await getMessages(groupId)), message]);
  return c.json({ adminNames: nextAdmins, message });
});

app.post(`${root}/group/members/remove`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが変更できます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const memberName = typeof body.name === "string" ? body.name.trim() : "";
  if (!memberName || memberName === session.name) {
    return c.json({ error: "自分自身は参加者管理から外せません。" }, 400);
  }
  const admins = group.adminNames ?? [];
  if (admins.includes(memberName) && admins.length === 1) {
    return c.json({ error: "最後の管理者は外せません。" }, 400);
  }
  const currentMembers = await getMembers(groupId);
  const removedMember = currentMembers.find(
    (member) => member.name === memberName,
  );
  if (!removedMember) {
    return c.json({ error: "参加者が見つかりません。" }, 404);
  }
  const members = currentMembers.filter(
    (member) => member.name !== memberName,
  );
  await kv.set(dataKey(groupId, "members"), members);
  await updateGroup(groupId, {
    adminNames: admins.filter((name) => name !== memberName),
  });
  if (removedMember.avatarImage?.path) {
    await ensureMediaBucket();
    await supabase()
      .storage.from(mediaBucket)
      .remove([removedMember.avatarImage.path]);
  }
  const pushDevices = await getPushDevices(groupId);
  await kv.set(
    dataKey(groupId, "push-devices"),
    pushDevices.filter((device) => device.name !== memberName),
  );
  return c.json({ removed: true, removedName: memberName });
});

app.post(`${root}/group/delete`, async (c) => {
  const token = c.req.header("X-Session-Token");
  const session = await getSession(token);
  if (!session || !token) {
    return c.json({ error: "もう一度参加してください。" }, 401);
  }
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけがグループを削除できます。" }, 403);
  }

  await kv.set(
    groupsKey,
    (await getGroups()).filter((item) => item.id !== groupId),
  );
  await kv.set(`sawakai:session:${token}`, {
    ...session,
    groupIds: sessionGroupIds(session).filter((id) => id !== groupId),
  });
  await Promise.all([
    kv.del(dataKey(groupId, "messages")),
    kv.del(dataKey(groupId, "members")),
    kv.del(dataKey(groupId, "analytics")),
    kv.del(dataKey(groupId, "brain-rounds")),
    kv.del(dataKey(groupId, "push-devices")),
    kv.del(returnCodeKey(groupId)),
  ]);
  try {
    await ensureMediaBucket();
    const client = supabase();
    const { data: files } = await client.storage.from(mediaBucket).list(groupId);
    if (files?.length) {
      await client.storage
        .from(mediaBucket)
        .remove(files.map((file) => `${groupId}/${file.name}`));
    }
  } catch {
    console.warn("Media cleanup could not be completed");
  }
  if (groupId === defaultGroupId) {
    await Promise.all([
      kv.del("sawakai:group-name"),
      kv.del("sawakai:invite-code"),
    ]);
  }

  const remainingGroups = (await getGroups()).filter((item) =>
    sessionGroupIds(session).includes(item.id),
  );
  return c.json({ deleted: true, remainingGroups });
});

app.get(`${root}/groups`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const allowed = new Set(sessionGroupIds(session));
  const groups: (Group & {
    imageUrl?: string;
    unreadCount: number;
    callAttention: number;
    latestMessage?: {
      sender: string;
      text: string;
      createdAt: string;
      hasAttachment: boolean;
      kind?: "message" | "system";
    };
  })[] = [];
  for (const storedGroup of await getGroups()) {
    const group = await getGroupWithImage(storedGroup);
    if (
      allowed.has(group.id) &&
      (await getMembers(group.id)).some(
        (member) => member.name === session.name,
      )
    ) {
      const messages = await getMessages(group.id);
      const readAt = new Date(
        session.readAt?.[group.id] ?? "1970-01-01T00:00:00.000Z",
      ).getTime();
      const unreadCount = messages.filter(
        (message) =>
          message.sender !== session.name &&
          new Date(message.createdAt).getTime() > readAt,
      ).length;
      const storedCalls =
        ((await kv.get(dmCallsKey(group.id))) as DmCall[] | undefined) ?? [];
      const callAttention = directCallAttentionFor(
        storedCalls,
        session.name,
        Date.now(),
      );
      const latest = messages.at(-1);
      groups.push({
        ...group,
        imageUrl: group.image?.signedUrl,
        unreadCount,
        callAttention,
        latestMessage: latest
          ? {
              sender: latest.sender,
              text: latest.text,
              createdAt: latest.createdAt,
              hasAttachment: Boolean(latest.attachment),
              kind: latest.kind,
            }
          : undefined,
      });
    }
  }
  return c.json({ groups });
});

app.post(`${root}/groups/read`, async (c) => {
  const token = c.req.header("X-Session-Token");
  const session = await getSession(token);
  if (!session || !token) {
    return c.json({ error: "もう一度参加してください。" }, 401);
  }
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  await kv.set(`sawakai:session:${token}`, {
    ...session,
    readAt: {
      ...(session.readAt ?? {}),
      [groupId]: new Date().toISOString(),
    },
  });
  return c.json({ read: true });
});

const maxCreatedGroups = 3;
const createCodeMaxFailures = 5;
const createCodeWindowMs = 10 * 60 * 1000;
const codeFailures = new Map<string, { count: number; resetAt: number }>();
const usedCreateCodesKey = "sawakai:used-create-codes";
const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function normalizeCreateCode(value: string): string {
  return value.normalize("NFKC").replace(/\s/g, "").toUpperCase();
}

function getCreateCodes(): string[] {
  return (Deno.env.get("GROUP_CREATE_CODES") ?? "")
    .split(",")
    .map(normalizeCreateCode)
    .filter(Boolean);
}

async function hashCode(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function clientKey(c: { req: { header: (name: string) => string | undefined } }) {
  return (
    c.req.header("cf-connecting-ip") ??
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

function isLockedOut(key: string): boolean {
  const record = codeFailures.get(key);
  return Boolean(
    record && record.resetAt > Date.now() && record.count >= createCodeMaxFailures,
  );
}

function recordFailure(key: string) {
  const now = Date.now();
  const record = codeFailures.get(key);
  codeFailures.set(
    key,
    record && record.resetAt > now
      ? { count: record.count + 1, resetAt: record.resetAt }
      : { count: 1, resetAt: now + createCodeWindowMs },
  );
}

const lockedOutMessage =
  "入力の間違いが続いたため、しばらくお待ちください（10分ほど）。";

type PermissionResult =
  | { ok: true; codeHash: string }
  | { ok: false; status: 400 | 403 | 429 | 503; error: string };

// 許可コードを確認する（使用済みの印は、グループを作れたあとに付ける）。
async function checkCreatePermission(
  key: string,
  rawCode: unknown,
): Promise<PermissionResult> {
  const codes = getCreateCodes();
  if (codes.length === 0) {
    return {
      ok: false,
      status: 503,
      error: "グループ作成の準備ができていません。運用者にお知らせください。",
    };
  }
  const failureKey = `create:${key}`;
  if (isLockedOut(failureKey)) {
    return { ok: false, status: 429, error: lockedOutMessage };
  }
  const code = typeof rawCode === "string" ? normalizeCreateCode(rawCode) : "";
  if (!code || !codes.includes(code)) {
    recordFailure(failureKey);
    return {
      ok: false,
      status: 403,
      error: code
        ? "許可コードが違います。運用者から聞いたコードをご確認ください。"
        : "許可コードを入力してください。",
    };
  }
  const codeHash = await hashCode(code);
  const used =
    ((await kv.get(usedCreateCodesKey)) as Record<string, unknown> | undefined) ??
    {};
  if (used[codeHash]) {
    return {
      ok: false,
      status: 403,
      error:
        "この許可コードは、すでに使われています。運用者に新しいコードをもらってください。",
    };
  }
  codeFailures.delete(failureKey);
  return { ok: true, codeHash };
}

async function markCreateCodeUsed(codeHash: string, groupId: string) {
  const used =
    ((await kv.get(usedCreateCodesKey)) as Record<string, unknown> | undefined) ??
    {};
  await kv.set(usedCreateCodesKey, {
    ...used,
    [codeHash]: { usedAt: new Date().toISOString(), groupId },
  });
}

function returnCodeKey(groupId: string): string {
  return `sawakai:group:${groupId}:admin-return`;
}

function normalizeReturnCode(value: string): string {
  return value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizePersonName(value: string): string {
  return value.normalize("NFKC").replace(/[\s\u3000\u200B\uFEFF]/g, "");
}

async function ensureReturnCode(groupId: string): Promise<string> {
  const existing = (await kv.get(returnCodeKey(groupId))) as string | undefined;
  if (existing) return existing;
  const taken = new Set<string>();
  for (const group of await getGroups()) {
    const value = (await kv.get(returnCodeKey(group.id))) as string | undefined;
    if (value) taken.add(value);
  }
  let code = "";
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    code = Array.from(bytes)
      .map((value) => codeAlphabet[value % codeAlphabet.length])
      .join("");
  } while (taken.has(code));
  await kv.set(returnCodeKey(groupId), code);
  return code;
}

function displayReturnCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

async function createGroupFor(name: string, creator: string): Promise<Group> {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  const inviteCode = Array.from(bytes)
    .map((value) => codeAlphabet[value % codeAlphabet.length])
    .join("");
  const group: Group = {
    id: crypto.randomUUID(),
    name,
    inviteCode,
    createdAt: new Date().toISOString(),
    adminNames: [creator],
    createdBy: creator,
    createdViaCreateFlow: true,
  };
  await kv.set(groupsKey, [...(await getGroups()), group]);
  await touchMember(group.id, creator);
  return group;
}

// 古いグループは最初に開いた人が作成者になるため、作成機能で作ったものだけを数える。
async function createdGroupCount(creator: string): Promise<number> {
  return (await getGroups()).filter(
    (group) => group.createdViaCreateFlow && group.createdBy === creator,
  ).length;
}

const createLimitMessage = (count: number) =>
  `この名前で作ったグループがすでに${count}つあります。作れるのは${maxCreatedGroups}つまでです。使っていないグループは、グループの画面から削除すると、新しく作れます。`;

app.post(`${root}/groups`, async (c) => {
  const token = c.req.header("X-Session-Token");
  const session = await getSession(token);
  if (!session || !token) {
    return c.json({ error: "もう一度参加してください。" }, 401);
  }
  const body = await c.req.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 20) {
    return c.json({ error: "グループ名は1〜20文字で入力してください。" }, 400);
  }
  const permission = await checkCreatePermission(
    clientKey(c),
    body.permissionCode,
  );
  if (!permission.ok) {
    return c.json({ error: permission.error }, permission.status);
  }
  const existing = await createdGroupCount(session.name);
  if (existing >= maxCreatedGroups) {
    return c.json({ error: createLimitMessage(existing) }, 403);
  }

  const group = await createGroupFor(name, session.name);
  await markCreateCodeUsed(permission.codeHash, group.id);
  const adminReturnCode = await ensureReturnCode(group.id);
  await kv.set(`sawakai:session:${token}`, {
    ...session,
    groupIds: [...new Set([...sessionGroupIds(session), group.id])],
  });
  return c.json({ group, adminReturnCode: displayReturnCode(adminReturnCode) });
});

// 参加前の人が、お名前とグループ名だけで最初のグループを作る。
app.post(`${root}/groups/create-first`, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const userName = typeof body.name === "string" ? body.name.trim() : "";
  const groupName =
    typeof body.groupName === "string" ? body.groupName.trim() : "";
  if (!userName || userName.length > 12) {
    return c.json({ error: "お名前は1〜12文字で入力してください。" }, 400);
  }
  if (!groupName || groupName.length > 20) {
    return c.json({ error: "グループ名は1〜20文字で入力してください。" }, 400);
  }
  const permission = await checkCreatePermission(
    clientKey(c),
    body.permissionCode,
  );
  if (!permission.ok) {
    return c.json({ error: permission.error }, permission.status);
  }
  const existing = await createdGroupCount(userName);
  if (existing >= maxCreatedGroups) {
    return c.json({ error: createLimitMessage(existing) }, 403);
  }

  const group = await createGroupFor(groupName, userName);
  await markCreateCodeUsed(permission.codeHash, group.id);
  const adminReturnCode = await ensureReturnCode(group.id);
  const token = crypto.randomUUID();
  await kv.set(`sawakai:session:${token}`, {
    name: userName,
    expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 30,
    groupIds: [group.id],
  });
  return c.json({
    token,
    user: { name: userName },
    activeGroupId: group.id,
    group,
    adminReturnCode: displayReturnCode(adminReturnCode),
  });
});

// 管理者が、再入室コードで戻る。
app.post(`${root}/groups/admin-return`, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name =
    typeof body.name === "string" ? normalizePersonName(body.name) : "";
  const code =
    typeof body.returnCode === "string" ? normalizeReturnCode(body.returnCode) : "";
  if (!name || !code) {
    return c.json({ error: "お名前と再入室コードを入力してください。" }, 400);
  }
  const failureKey = `return:${clientKey(c)}`;
  if (isLockedOut(failureKey)) {
    return c.json({ error: lockedOutMessage }, 429);
  }
  let found: Group | undefined;
  for (const group of await getGroups()) {
    const stored = normalizeReturnCode(
      String((await kv.get(returnCodeKey(group.id))) ?? ""),
    );
    if (stored && stored === code) {
      found = group;
      break;
    }
  }
  const matchedAdmin = found?.adminNames?.find(
    (adminName) => normalizePersonName(adminName) === name,
  );
  if (!found || !matchedAdmin) {
    recordFailure(failureKey);
    return c.json(
      {
        error: found
          ? `再入室コードは合っています。お名前は「${(found.adminNames ?? []).join("」か「")}」と入力してください。`
          : "お名前か再入室コードが違います。もう一度ご確認ください。",
      },
      403,
    );
  }
  codeFailures.delete(failureKey);

  const token = crypto.randomUUID();
  await kv.set(`sawakai:session:${token}`, {
    name: matchedAdmin,
    expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 30,
    groupIds: [found.id],
  });
  await touchMember(found.id, matchedAdmin);
  return c.json({ token, user: { name: matchedAdmin }, activeGroupId: found.id });
});

app.post(`${root}/groups/join`, async (c) => {
  const token = c.req.header("X-Session-Token");
  const session = await getSession(token);
  if (!session || !token) {
    return c.json({ error: "もう一度参加してください。" }, 401);
  }
  const body = await c.req.json().catch(() => ({}));
  const code =
    typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";
  const group = (await getGroups()).find(
    (candidate) => candidate.inviteCode.toLowerCase() === code.toLowerCase(),
  );
  if (!group) return c.json({ error: "招待コードが違います。" }, 403);

  await kv.set(`sawakai:session:${token}`, {
    ...session,
    groupIds: [...new Set([...sessionGroupIds(session), group.id])],
  });
  await touchMember(group.id, session.name);
  return c.json({ group });
});

app.get(`${root}/activities/latest`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const latest = (await getGroupActivities(groupId)).at(-1) ?? null
  return c.json({ activity: latest })
})

app.post(`${root}/activities/invite`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const group = await groupWithAdmin(groupId, session.name)
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが通知を送れます。" }, 403)
  }
  const body = await c.req.json().catch(() => ({}))
  const memberNames = new Set(
    (await getMembers(groupId)).map((member) => member.name),
  )
  const recipientNames = new Set<string>(
    Array.isArray(body.participants)
      ? body.participants.filter(
          (name: unknown): name is string =>
            typeof name === "string" &&
            name !== session.name &&
            memberNames.has(name),
        )
      : [],
  )
  if (!recipientNames.size) {
    return c.json(
      { error: "通知する参加者を1人以上選んでください。" },
      400,
    )
  }
  const gameNames: Record<GroupActivityKind, string> = {
    shiritori: "しりとり",
    association: "連想リレー",
    memory: "思い出お題",
  }
  const kind: GroupActivityKind = [
    "shiritori",
    "association",
    "memory",
  ].includes(body.kind)
    ? body.kind
    : "shiritori"
  const result = await sendPushNotifications(
    groupId,
    session.name,
    "",
    false,
    {
      recipientNames,
      title: "みんなの遊びのお誘い",
      body: `${session.name}さんから「${gameNames[kind]}」のお誘いです。アプリを開いて参加しましょう。`,
      tag: `activity-invite-${groupId}`,
    },
  )
  return c.json({
    notifiedCount: result.notifiedCount,
    selectedCount: recipientNames.size,
  })
})

app.post(`${root}/activities`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const group = await groupWithAdmin(groupId, session.name)
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者が遊びを開始できます。" }, 403)
  }
  const body = await c.req.json().catch(() => ({}))
  const kind: GroupActivityKind = [
    "shiritori",
    "association",
    "memory",
  ].includes(body.kind)
    ? body.kind
    : "shiritori"
  const memberNames = new Set(
    (await getMembers(groupId)).map((item) => item.name),
  )
  const participants: string[] = Array.isArray(body.participants)
    ? [
        ...new Set<string>(
          body.participants.filter(
            (name: unknown): name is string =>
              typeof name === "string" && memberNames.has(name),
          ),
        ),
      ]
    : []
  if (participants.length < 2) {
    return c.json({ error: "参加者を2人以上選んでください。" }, 400)
  }
  const memoryPrompts = [
    "子どものころ好きだった遊び",
    "昔よく食べた懐かしい料理",
    "春になると思い出すこと",
    "行ってみたい日本の場所",
    "好きだった歌や音楽",
    "学校で楽しかった思い出",
    "家族と出かけた思い出",
    "昔使っていた懐かしい道具",
  ]
  const activity: GroupActivity = {
    id: crypto.randomUUID(),
    kind,
    participants,
    turnIndex: 0,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: session.name,
    prompt:
      kind === "association"
        ? "バナナ"
        : kind === "memory"
          ? memoryPrompts[Math.floor(Math.random() * memoryPrompts.length)]
          : "",
    entries: [],
  }
  const current = (await getGroupActivities(groupId)).map((item) =>
    item.status === "active" ? { ...item, status: "finished" as const } : item,
  )
  await kv.set(
    dataKey(groupId, "activities"),
    [...current, activity].slice(-30),
  )
  return c.json({ activity })
})

app.post(`${root}/activities/:activityId/answer`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const activities = await getGroupActivities(groupId)
  const index = activities.findIndex(
    (item) => item.id === c.req.param("activityId"),
  )
  if (index < 0) return c.json({ error: "この遊びが見つかりません。" }, 404)
  const activity = activities[index]
  if (activity.status !== "active") {
    return c.json({ error: "この遊びは終了しています。" }, 409)
  }
  const currentName =
    activity.participants[activity.turnIndex % activity.participants.length]
  if (currentName !== session.name) {
    return c.json({ error: `今は${currentName}さんの番です。` }, 409)
  }
  const body = await c.req.json().catch(() => ({}))
  const text = typeof body.text === "string" ? body.text.trim() : ""
  if (!text || text.length > 40) {
    return c.json({ error: "1〜40文字で入力してください。" }, 400)
  }
  if (activity.kind === "shiritori") {
    const normalized = normalizeJapaneseWord(text)
    if (!normalized || normalized.endsWith("ん")) {
      return c.json(
        { error: "「ん」で終わらない言葉を入力してください。" },
        400,
      )
    }
    const previous = activity.entries.at(-1)?.text
    const required = previous ? lastShiritoriCharacter(previous) : ""
    if (required && !normalized.startsWith(required)) {
      return c.json(
        { error: `「${required}」から始まる言葉を入力してください。` },
        400,
      )
    }
    if (
      activity.entries.some(
        (entry) => normalizeJapaneseWord(entry.text) === normalized,
      )
    ) {
      return c.json({ error: "その言葉は一度使われています。" }, 400)
    }
  } else if (activity.kind === "association") {
    // Associations are subjective, so only objective relay rules are enforced.
    const normalized = normalizeAssociationWord(text)
    if (normalized === normalizeAssociationWord(activity.prompt)) {
      return c.json(
        { error: "前の言葉とは違う、思い浮かんだ言葉を入力してください。" },
        400,
      )
    }
    if (
      activity.entries.some(
        (entry) => normalizeAssociationWord(entry.text) === normalized,
      )
    ) {
      return c.json(
        { error: "その言葉は一度使われています。別の言葉を考えてみましょう。" },
        400,
      )
    }
  }
  const entry: GroupActivityEntry = {
    name: session.name,
    text,
    createdAt: new Date().toISOString(),
  }
  const next: GroupActivity = {
    ...activity,
    entries: [...activity.entries, entry],
    turnIndex: (activity.turnIndex + 1) % activity.participants.length,
    prompt: activity.kind === "association" ? text : activity.prompt,
  }
  const updated = [...activities]
  updated[index] = next
  await kv.set(dataKey(groupId, "activities"), updated)
  return c.json({ activity: next })
})

app.post(`${root}/activities/:activityId/skip`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const group = await groupWithAdmin(groupId, session.name)
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが順番を送れます。" }, 403)
  }
  const activities = await getGroupActivities(groupId)
  const index = activities.findIndex(
    (item) => item.id === c.req.param("activityId"),
  )
  if (index < 0) return c.json({ error: "この遊びが見つかりません。" }, 404)
  const activity = activities[index]
  const next = {
    ...activity,
    turnIndex: (activity.turnIndex + 1) % activity.participants.length,
  }
  activities[index] = next
  await kv.set(dataKey(groupId, "activities"), activities)
  return c.json({ activity: next })
})

app.post(`${root}/activities/:activityId/finish`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const group = await groupWithAdmin(groupId, session.name)
  const activities = await getGroupActivities(groupId)
  const index = activities.findIndex(
    (item) => item.id === c.req.param("activityId"),
  )
  if (index < 0) return c.json({ error: "この遊びが見つかりません。" }, 404)
  const activity = activities[index]
  const admin = Boolean(group && isGroupAdmin(group, session.name))
  if (
    !admin &&
    !(await participantMayEndPlay(groupId, session.name, activity.participants))
  ) {
    return c.json({ error: "管理者だけが終了できます。" }, 403)
  }
  activities[index] = {
    ...activity,
    status: "finished",
    ...(admin ? {} : { closeReason: "admin-away" as const }),
  }
  await kv.set(dataKey(groupId, "activities"), activities)
  return c.json({ activity: activities[index] })
})

app.get(`${root}/brain/rounds`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }

  const mode = c.req.query("mode") === "practice" ? "practice" : "group"
  const rounds = await getBrainRounds(groupId)
  const visibleRounds = rounds.filter(
    (round) =>
      round.mode === mode &&
      (round.mode === "group" || round.createdBy === session.name) &&
      hasValidBrainQuestions(round),
  )
  const latest = visibleRounds.at(-1)
  const today = todayInJapan()
  const todayGroupRounds = rounds.filter(
    (round) =>
      round.mode === "group" &&
      todayInJapan(new Date(round.createdAt)) === today,
  )
  const bestByName = new Map<string, number>()
  for (const round of todayGroupRounds) {
    for (const response of Object.values(round.responses)) {
      bestByName.set(
        response.name,
        Math.max(bestByName.get(response.name) ?? 0, response.score),
      )
    }
  }
  const todayBest = [...bestByName.entries()]
    .map(([name, score]) => ({ name, score }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "ja"))
  const myTodayPlays = todayGroupRounds.filter(
    (round) => round.responses[session.name],
  ).length
  const leaderboard = latest
    ? Object.values(latest.responses)
        .sort(
          (a, b) =>
            b.score - a.score ||
            new Date(a.submittedAt).getTime() -
              new Date(b.submittedAt).getTime(),
        )
        .map((response, index) => ({
          rank: index + 1,
          name: response.name,
          score: response.score,
        }))
    : []
  const mine = latest?.responses[session.name]

  return c.json({
    round: latest ? publicRound(latest, session.name) : null,
    result:
      latest && mine
        ? {
            score: mine.score,
            answers: mine.answers,
            questions: latest.questions,
          }
        : null,
    leaderboard,
    todayBest,
    myTodayBest: bestByName.get(session.name) ?? 0,
    myTodayPlays,
  })
})

app.post(`${root}/brain/rounds`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const body = await c.req.json().catch(() => ({}))
  const mode: BrainRound["mode"] =
    body.mode === "practice" ? "practice" : "group"
  const difficulty: BrainDifficulty = ["easy", "normal", "challenge"].includes(
    body.difficulty,
  )
    ? body.difficulty
    : "normal"
  if (mode === "group") {
    const group = await groupWithAdmin(groupId, session.name)
    if (!group || !isGroupAdmin(group, session.name)) {
      return c.json({ error: "みんなの回は管理者が開始できます。" }, 403)
    }
  }

  const rounds = await getBrainRounds(groupId)
  const usedPrompts = todayBrainPrompts(rounds)
  const owner = brainDraftOwner(mode, session.name)
  const draftKey = brainDraftKey(groupId, mode, difficulty, owner)
  const draft = (await kv.get(draftKey)) as BrainDraft | undefined
  const usable = Boolean(draft && draftIsUsable(draft, usedPrompts))
  if (usable) await kv.del(draftKey).catch(() => undefined)
  const questions = usable && draft
    ? draft.questions
    : includeAddedBrainQuestion(
        fallbackBrainQuestions(usedPrompts, difficulty, rounds.length),
        difficulty,
        rounds.length,
        usedPrompts,
      )
  const nextRounds = rounds.map((round) =>
    round.status === "active" &&
    round.mode === mode &&
    (mode === "group" || round.createdBy === session.name)
      ? { ...round, status: "finished" as const }
      : round,
  )
  const round: BrainRound = {
    id: crypto.randomUUID(),
    schemaVersion: 3,
    mode,
    difficulty,
    createdAt: new Date().toISOString(),
    createdBy: session.name,
    status: "active",
    questions,
    responses: {},
  }
  await kv.set(
    dataKey(groupId, "brain-rounds"),
    [...nextRounds, round].slice(-80),
  )
  continueAfterResponse(
    prepareBrainDraft(groupId, mode, difficulty, owner),
  )
  return c.json({
    round: publicRound(round, session.name),
    source: usable ? "gemini" : "fallback",
  })
})

app.post(`${root}/brain/rounds/prepare`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const body = await c.req.json().catch(() => ({}))
  const mode: BrainRound["mode"] =
    body.mode === "practice" ? "practice" : "group"
  const difficulty: BrainDifficulty = ["easy", "normal", "challenge"].includes(
    body.difficulty,
  )
    ? body.difficulty
    : "normal"
  if (mode === "group") {
    const group = await groupWithAdmin(groupId, session.name)
    if (!group || !isGroupAdmin(group, session.name)) {
      return c.json({ ok: true })
    }
  }
  continueAfterResponse(
    prepareBrainDraft(
      groupId,
      mode,
      difficulty,
      brainDraftOwner(mode, session.name),
    ),
  )
  return c.json({ ok: true })
})

app.post(`${root}/brain/rounds/:roundId/submit`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"))
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401)
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session)
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403)
  }
  const body = await c.req.json().catch(() => ({}))
  const answers = Array.isArray(body.answers)
    ? body.answers.map((answer: unknown) => Number(answer))
    : []
  if (
    answers.length !== 5 ||
    answers.some(
      (answer: number) => !Number.isInteger(answer) || answer < 0 || answer > 2,
    )
  ) {
    return c.json({ error: "5問すべてに答えてください。" }, 400)
  }

  const rounds = await getBrainRounds(groupId)
  const index = rounds.findIndex((round) => round.id === c.req.param("roundId"))
  if (index < 0) return c.json({ error: "この回が見つかりません。" }, 404)
  const round = rounds[index]
  if (!hasValidBrainQuestions(round)) {
    return c.json(
      { error: "古い形式の問題です。新しい5問を開始してください。" },
      409,
    )
  }
  if (round.mode === "practice" && round.createdBy !== session.name) {
    return c.json({ error: "この練習には参加できません。" }, 403)
  }
  if (round.responses[session.name]) {
    return c.json({ error: "この回は回答済みです。" }, 409)
  }
  const score = round.questions.reduce(
    (total, question, questionIndex) =>
      total + (question.correctIndex === answers[questionIndex] ? 1 : 0),
    0,
  )
  const response: BrainResponse = {
    name: session.name,
    answers,
    score,
    submittedAt: new Date().toISOString(),
  }
  const updated: BrainRound = {
    ...round,
    responses: { ...round.responses, [session.name]: response },
  }
  const nextRounds = [...rounds]
  nextRounds[index] = updated
  await kv.set(dataKey(groupId, "brain-rounds"), nextRounds)

  const leaderboard = Object.values(updated.responses)
    .sort(
      (a, b) =>
        b.score - a.score ||
        new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime(),
    )
    .map((item, itemIndex) => ({
      rank: itemIndex + 1,
      name: item.name,
      score: item.score,
    }))
  return c.json({
    result: { score, answers, questions: updated.questions },
    leaderboard,
  })
})

app.get(`${root}/push/public-key`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const keys = await getVapidKeys();
  return c.json({ publicKey: keys.publicKey });
});

app.post(`${root}/push/subscribe`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const body = await c.req.json().catch(() => ({}));
  const subscription = body.subscription;
  const endpoint =
    typeof subscription?.endpoint === "string" ? subscription.endpoint : "";
  const p256dh =
    typeof subscription?.keys?.p256dh === "string"
      ? subscription.keys.p256dh
      : "";
  const auth =
    typeof subscription?.keys?.auth === "string"
      ? subscription.keys.auth
      : "";
  if (!endpoint.startsWith("https://") || !p256dh || !auth) {
    return c.json({ error: "通知端末を登録できませんでした。" }, 400);
  }
  const device: PushDevice = {
    name: session.name,
    endpoint,
    expirationTime:
      typeof subscription.expirationTime === "number"
        ? subscription.expirationTime
        : null,
    keys: { p256dh, auth },
    preview: body.preview !== false,
    quietHours: body.quietHours === true,
    appBadge: body.appBadge !== false,
    updatedAt: new Date().toISOString(),
  };
  let registeredGroups = 0;
  for (const groupId of sessionGroupIds(session)) {
    const isMember = (await getMembers(groupId)).some(
      (member) => member.name === session.name,
    );
    if (!isMember) continue;
    const devices = await getPushDevices(groupId);
    await kv.set(dataKey(groupId, "push-devices"), [
      ...devices.filter((item) => item.endpoint !== endpoint),
      device,
    ]);
    registeredGroups += 1;
  }
  return c.json({ subscribed: true, registeredGroups });
});

app.post(`${root}/push/test`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const body = await c.req.json().catch(() => ({}));
  const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  if (!endpoint.startsWith("https://")) {
    return c.json(
      { error: "この端末のバックグラウンド通知が登録されていません。通知をオンにしてから、もう一度お試しください。" },
      400,
    );
  }
  const result = await sendPushNotifications(groupId, "", "", false, {
    recipientNames: new Set([session.name]),
    endpoint,
    title: "茶話会・みんなで脳活",
    body: "通知のテストです。画面を閉じて、通知とアイコンの数字を確認してください。",
    tag: `push-test-${session.name}`,
    fixedBody: true,
    ttlSeconds: 5 * 60,
    urgent: true,
    bypassQuietHours: true,
    badgeFloor: 1,
    eventAt: Date.now(),
  });
  if (!result.notifiedCount) {
    return c.json(
      {
        error:
          "この端末へ通知を送れませんでした。通知をオンにしてから、もう一度お試しください。",
      },
      400,
    );
  }
  return c.json({ ok: true, badgeCount: result.badgeCount });
});

app.post(`${root}/push/unsubscribe`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const body = await c.req.json().catch(() => ({}));
  const endpoint = typeof body.endpoint === "string" ? body.endpoint : "";
  if (!endpoint) return c.json({ unsubscribed: true });
  for (const groupId of sessionGroupIds(session)) {
    const devices = await getPushDevices(groupId);
    await kv.set(
      dataKey(groupId, "push-devices"),
      devices.filter((device) => device.endpoint !== endpoint),
    );
  }
  return c.json({ unsubscribed: true });
});

app.post(`${root}/analytics/events`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const event = typeof body.event === "string" ? body.event : "";
  if (!allowedAnalyticsEvents.has(event)) {
    return c.json({ error: "記録できない操作です。" }, 400);
  }

  const analyticsKey = dataKey(groupId, "analytics");
  const current = ((await kv.get(analyticsKey)) as Analytics | undefined) ?? {
    counts: {},
    updatedAt: new Date().toISOString(),
  };
  const next: Analytics = {
    counts: {
      ...current.counts,
      [event]: (current.counts[event] ?? 0) + 1,
    },
    updatedAt: new Date().toISOString(),
  };
  await kv.set(analyticsKey, next);
  return c.json({ recorded: true });
});

app.get(`${root}/analytics/summary`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);
  const group = await groupWithAdmin(groupId, session.name);
  if (!group || !isGroupAdmin(group, session.name)) {
    return c.json({ error: "管理者だけが確認できます。" }, 403);
  }

  const analyticsKey = dataKey(groupId, "analytics");
  const summary = ((await kv.get(analyticsKey)) as Analytics | undefined) ?? {
    counts: {},
    updatedAt: null,
  };
  return c.json(summary);
});

app.post(`${root}/messages`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  const body = await c.req.json().catch(() => ({}));
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 500) {
    return c.json({ error: "返事は1〜500文字で入力してください。" }, 400);
  }

  const message: Message = {
    id: crypto.randomUUID(),
    sender: session.name,
    text,
    createdAt: new Date().toISOString(),
    avatar: avatarFor(session.name),
  };
  await storeMessages(groupId, [...(await getMessages(groupId)), message]);
  try {
    await sendPushNotifications(groupId, session.name, message.text);
  } catch {
    console.warn("Push notification processing failed");
  }
  return c.json({ message });
});

app.post(`${root}/messages/media`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  const formData = await c.req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "画像または動画を選んでください。" }, 400);
  }
  const isImage = ["image/webp", "image/jpeg", "image/png"].includes(file.type);
  const isVideo = ["video/mp4", "video/webm"].includes(file.type);
  if (!isImage && !isVideo) {
    return c.json({ error: "送信できるのは画像、MP4、WebMです。" }, 400);
  }
  const limit = isImage ? 2 * 1024 * 1024 : maxMediaVideoSize;
  if (file.size > limit) {
    return c.json(
      {
        error: isImage
          ? "画像は2MB以下にしてください。"
          : "動画は50MB以下にしてください。",
      },
      400,
    );
  }

  await ensureMediaBucket();
  const extension =
    file.type === "image/webp"
      ? "webp"
      : file.type === "image/png"
        ? "png"
        : file.type === "image/jpeg"
          ? "jpg"
          : file.type === "video/webm"
            ? "webm"
            : "mp4";
  const path = `${groupId}/${crypto.randomUUID()}.${extension}`;
  const client = supabase();
  const { error: uploadError } = await client.storage
    .from(mediaBucket)
    .upload(path, await file.arrayBuffer(), {
      contentType: file.type,
      cacheControl: "86400",
      upsert: false,
    });
  if (uploadError) {
    console.error("Media upload failed", uploadError.message);
    return c.json({ error: "ファイルを送信できませんでした。" }, 502);
  }
  const { data: signed } = await client.storage
    .from(mediaBucket)
    .createSignedUrl(path, 24 * 60 * 60);
  const suppliedText = formData.get("text");
  const caption =
    typeof suppliedText === "string" ? suppliedText.trim().slice(0, 500) : "";
  const message: Message = {
    id: crypto.randomUUID(),
    sender: session.name,
    text: caption || (isImage ? "画像を送信しました。" : "動画を送信しました。"),
    createdAt: new Date().toISOString(),
    avatar: avatarFor(session.name),
    attachment: {
      path,
      kind: isImage ? "image" : "video",
      mimeType: file.type,
      size: file.size,
      fileName: file.name.slice(0, 100),
      signedUrl: signed?.signedUrl,
      signedUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    },
  };
  await storeMessages(groupId, [...(await getMessages(groupId)), message]);
  try {
    await sendPushNotifications(groupId, session.name, message.text, true);
  } catch {
    console.warn("Push notification processing failed");
  }
  return c.json({ message });
});

app.get(`${root}/suggestions`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) return c.json({ error: "このグループには参加していません。" }, 403);

  c.header("Cache-Control", "no-store, no-cache, must-revalidate");
  const messages = await getMessages(groupId);
  const latestText = messages.at(-1)?.text || "";
  const fallback = latestText.includes("土曜")
    ? ["土曜でいいね", "何時ごろにしますか？"]
    : latestText.includes("？") || latestText.includes("?")
      ? ["はい、そうしましょう", "教えてくれてありがとう"]
      : ["そうですね", "ありがとうございます"];

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return c.json({ suggestions: fallback, source: "fallback" });
  }

  const conversation = messages
    .filter((message) => message.kind !== "system")
    .slice(-6)
    .map((message) => `${message.sender}: ${message.text}`)
    .join("\n");

  try {
    const modelsResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
    );
    const modelsResult = modelsResponse.ok
      ? await modelsResponse.json()
      : { models: [] };
    const availableModels = Array.isArray(modelsResult.models)
      ? modelsResult.models.filter(
          (model: {
            name?: string;
            supportedGenerationMethods?: string[];
          }) =>
            typeof model.name === "string" &&
            model.supportedGenerationMethods?.includes("generateContent"),
        )
      : [];
    const configuredModel = Deno.env.get("GEMINI_MODEL");
    const preferredNames = [
      configuredModel,
    ].filter(Boolean);
    const flashModels = availableModels.filter(
      (candidate: { name: string }) =>
        candidate.name.includes("flash") &&
        !candidate.name.includes("image") &&
        !candidate.name.includes("live") &&
        !candidate.name.includes("tts"),
    );
    const versionedModels = flashModels.filter(
      (candidate: { name: string }) =>
        /-\d{3}$/.test(candidate.name) ||
        candidate.name.includes("preview") ||
        candidate.name.includes("experimental"),
    );
    const candidates = [
      ...preferredNames
        .map((name) =>
          flashModels.find(
            (candidate: { name: string }) => candidate.name === name,
          ),
        )
        .filter(Boolean),
      ...versionedModels,
      ...flashModels,
    ].filter(
      (
        candidate: { name: string } | undefined,
        index: number,
        list: ({ name: string } | undefined)[],
      ) =>
        candidate &&
        list.findIndex((item) => item?.name === candidate.name) === index,
    ) as { name: string }[];

    if (!candidates.length) {
      console.error("No Gemini generateContent model is available");
      return c.json({ suggestions: fallback, source: "fallback" });
    }

    const requestBody = JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: "高齢者向けグループチャットの返信支援です。会話に自然に続く、簡単で親しみのある日本語の返信案を1〜2件作ってください。各案は40文字以内とし、難しい言葉、絵文字、断定的な助言、会話にない個人情報を含めないでください。",
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: `次の会話への返信案：\n${conversation}` }],
        },
      ],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 160,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            replies: {
              type: "ARRAY",
              minItems: 1,
              maxItems: 2,
              items: { type: "STRING" },
            },
          },
          required: ["replies"],
        },
      },
    });

    for (const candidate of candidates) {
      const candidateResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${candidate.name}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestBody,
        },
      );

      if (!candidateResponse.ok) continue;

      const result = await candidateResponse.json().catch(() => null);
      const raw = result?.candidates?.[0]?.content?.parts?.[0]?.text;
      const suggestions = parseReplies(raw);
      if (suggestions.length) {
        return c.json({ suggestions, source: "gemini" });
      }
    }

    return c.json({ suggestions: fallback, source: "fallback" });
  } catch (error) {
    console.warn("Gemini unavailable; using fallback replies");
    return c.json({ suggestions: fallback, source: "fallback" });
  }
});


// ---- 音声入力（録音 → Gemini で文字化。音声は保存しない） ----
const transcribeMaxBytes = 4 * 1024 * 1024;
const transcribeWindowMs = 60 * 1000;
const transcribeMaxPerWindow = 6;
const transcribeHits = new Map<string, number[]>();

app.post(`${root}/voice/transcribe`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    return c.json({ error: "音声入力の設定が完了していません。" }, 503);
  }
  const now = Date.now();
  const hits = (transcribeHits.get(session.name) ?? []).filter(
    (time) => now - time < transcribeWindowMs,
  );
  if (hits.length >= transcribeMaxPerWindow) {
    return c.json(
      { error: "音声入力を続けて使いすぎました。少し待ってからお試しください。" },
      429,
    );
  }
  transcribeHits.set(session.name, [...hits, now]);

  const mimeType = (c.req.header("Content-Type") ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!/^audio\/(webm|mp4|mpeg|mpga|m4a|x-m4a|aac|ogg|wav|x-wav|flac)$/.test(mimeType)) {
    return c.json({ error: "この録音形式には対応していません。" }, 415);
  }
  const audio = new Uint8Array(await c.req.arrayBuffer());
  if (audio.byteLength < 1000) {
    return c.json({ error: "声が録音できませんでした。もう一度話してください。" }, 422);
  }
  if (audio.byteLength > transcribeMaxBytes) {
    return c.json({ error: "録音が長すぎます。短く区切って話してください。" }, 413);
  }
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < audio.length; i += chunk) {
    binary += String.fromCharCode(...audio.subarray(i, i + chunk));
  }
  const data = btoa(binary);
  const buildBody = (model: string) =>
    JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: "音声を日本語の文字に起こしてください。話された内容だけを出力します。「えー」「あのー」などの言い淀みは除き、読みやすい位置に句読点を付けてください。内容の追加、要約、翻訳、返答、説明はしないでください。声が聞き取れない、または無音の場合は何も出力しないでください。",
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data } },
            { text: "この音声の内容を文字にしてください。" },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 2048,
        // 2.5系は「思考」が出力枠を消費して本文が空になるため止める
        ...(/gemini-2\.5/.test(model)
          ? { thinkingConfig: { thinkingBudget: 0 } }
          : {}),
      },
    });
  const configured = Deno.env.get("GEMINI_MODEL");
  const preferred = [
    configured,
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash",
  ]
    .filter((name): name is string => Boolean(name))
    .map((name) => name.replace(/^models\//, ""));
  // 利用できるモデル名をキーから実際に取得し、音声に使える flash 系を追加する
  const discovered: string[] = [];
  try {
    const listResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
      {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (listResponse.ok) {
      const listResult = await listResponse.json().catch(() => ({}));
      for (const model of listResult.models ?? []) {
        const name = String(model.name ?? "").replace(/^models\//, "");
        if (
          model.supportedGenerationMethods?.includes("generateContent") &&
          name.includes("flash") &&
          !/image|live|tts|thinking|exp|vision|embed/.test(name)
        ) {
          discovered.push(name);
        }
      }
    } else {
      console.warn("transcribe model list failed", listResponse.status);
    }
  } catch (reason) {
    console.warn("transcribe model list error", String(reason).slice(0, 200));
  }
  const models = [...new Set([...preferred, ...discovered])].slice(0, 6);
  let lastStatus = 0;
  let lastReason = "";
  const deadline = Date.now() + 35000;
  for (const model of models) {
    const remaining = deadline - Date.now();
    if (remaining < 3000) break;
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          signal: AbortSignal.timeout(Math.min(15000, remaining)),
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: buildBody(model),
        },
      );
      if (!response.ok) {
        lastStatus = response.status;
        lastReason = (await response.text().catch(() => "")).slice(0, 300);
        console.warn(`transcribe ${model} failed`, response.status, lastReason);
        continue;
      }
      const result = await response.json().catch(() => null);
      const parts: { text?: string; thought?: boolean }[] =
        result?.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((part) => !part.thought && typeof part.text === "string")
        .map((part) => part.text)
        .join("")
        .trim()
        .slice(0, 500);
      if (!text) {
        const finish = result?.candidates?.[0]?.finishReason ?? "none";
        const blocked = result?.promptFeedback?.blockReason ?? "";
        console.warn(`transcribe ${model} empty`, finish, blocked);
        if (finish === "STOP" && !blocked) {
          return c.json(
            { error: "声が聞き取れませんでした。もう一度、はっきり話してください。" },
            422,
          );
        }
        lastStatus = 200;
        lastReason = `finish=${finish} ${blocked}`;
        continue;
      }
      return c.json({ text });
    } catch (reason) {
      lastReason = String(reason).slice(0, 200);
      console.warn(`transcribe ${model} error`, lastReason);
    }
  }
  return c.json(
    {
      error: `文字にできませんでした。しばらくしてからお試しください。（原因コード：${lastStatus || "通信"}）`,
    },
    502,
  );
});

app.get(`${root}/nine-puzzles/latest`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const activity =
    (await getPuzzleSessions(context.groupId)).at(-1) ?? null;
  return c.json({ activity });
});

app.post(`${root}/nine-puzzles`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者が遊びを開始できます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const participants: string[] = Array.isArray(body.participants)
    ? [
        ...new Set<string>(
          body.participants.filter(
            (name: unknown): name is string =>
              typeof name === "string" && memberNames.has(name),
          ),
        ),
      ]
    : [];
  if (participants.length < 2) {
    return c.json({ error: "参加者を2人以上選んでください。" }, 400);
  }
  const previous = (await getPuzzleSessions(context.groupId)).map((activity) =>
    activity.status === "active"
      ? { ...activity, status: "finished" as const }
      : activity,
  );
  const activity: PuzzleSession = {
    id: crypto.randomUUID(),
    kind: "nine-puzzle",
    participants,
    turnIndex: 0,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: context.session.name,
    prompt: "1から9までを順番に並べましょう",
    entries: [],
    board: shuffledPuzzleBoard(),
    moves: 0,
  };
  await kv.set(
    puzzleDataKey(context.groupId),
    [...previous, activity].slice(-30),
  );
  return c.json({ activity });
});

app.post(`${root}/nine-puzzles/invite`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが通知を送れます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const recipientNames = new Set<string>(
    Array.isArray(body.participants)
      ? body.participants.filter(
          (name: unknown): name is string =>
            typeof name === "string" &&
            name !== context.session.name &&
            memberNames.has(name),
        )
      : [],
  );
  if (!recipientNames.size) {
    return c.json(
      { error: "通知する参加者を1人以上選んでください。" },
      400,
    );
  }
  const notifiedCount = await sendPuzzleInvitations(
    context.groupId,
    context.session.name,
    recipientNames,
  );
  return c.json({ notifiedCount, selectedCount: recipientNames.size });
});

app.post(`${root}/nine-puzzles/:puzzleId/move`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const activities = await getPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "このパズルが見つかりません。" }, 404);
  }
  const activity = activities[index];
  if (activity.status !== "active") {
    return c.json({ error: "このパズルは終了しています。" }, 409);
  }
  const currentName =
    activity.participants[activity.turnIndex % activity.participants.length];
  if (currentName !== context.session.name) {
    return c.json({ error: `今は${currentName}さんの番です。` }, 409);
  }
  const body = await c.req.json().catch(() => ({}));
  const first = Number(body.first);
  const second = Number(body.second);
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(second) ||
    first < 0 ||
    first > 8 ||
    second < 0 ||
    second > 8 ||
    first === second
  ) {
    return c.json({ error: "入れ替える2枚を選んでください。" }, 400);
  }
  const board = [...activity.board];
  [board[first], board[second]] = [board[second], board[first]];
  const complete = puzzleComplete(board);
  const next: PuzzleSession = {
    ...activity,
    board,
    moves: activity.moves + 1,
    status: complete ? "finished" : "active",
    turnIndex: complete
      ? activity.turnIndex
      : (activity.turnIndex + 1) % activity.participants.length,
  };
  activities[index] = next;
  await kv.set(puzzleDataKey(context.groupId), activities);
  return c.json({ activity: next, complete });
});

app.post(`${root}/nine-puzzles/:puzzleId/skip`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが順番を送れます。" }, 403);
  }
  const activities = await getPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "このパズルが見つかりません。" }, 404);
  }
  const activity = activities[index];
  const next = {
    ...activity,
    turnIndex: (activity.turnIndex + 1) % activity.participants.length,
  };
  activities[index] = next;
  await kv.set(puzzleDataKey(context.groupId), activities);
  return c.json({ activity: next });
});

app.post(`${root}/nine-puzzles/:puzzleId/finish`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const admin = await puzzleIsAdmin(context.groupId, context.session.name);
  const activities = await getPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "このパズルが見つかりません。" }, 404);
  }
  if (
    !admin &&
    !(await participantMayEndPlay(
      context.groupId,
      context.session.name,
      activities[index].participants,
    ))
  ) {
    return c.json({ error: "管理者だけが終了できます。" }, 403);
  }
  activities[index] = {
    ...activities[index],
    status: "finished",
    ...(admin ? {} : { closeReason: "admin-away" as const }),
  };
  await kv.set(puzzleDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.get(`${root}/proverb-puzzles/latest`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const activity =
    (await getProverbPuzzleSessions(context.groupId)).at(-1) ?? null;
  return c.json({ activity });
});

app.post(`${root}/proverb-puzzles`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者が遊びを開始できます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const participants: string[] = Array.isArray(body.participants)
    ? [
        ...new Set<string>(
          body.participants.filter(
            (name: unknown): name is string =>
              typeof name === "string" && memberNames.has(name),
          ),
        ),
      ]
    : [];
  if (participants.length < 2) {
    return c.json({ error: "参加者を2人以上選んでください。" }, 400);
  }
  const previous = (await getProverbPuzzleSessions(context.groupId)).map(
    (activity) =>
      activity.status === "active"
        ? { ...activity, status: "finished" as const }
        : activity,
  );
  const questions = shuffledItems(proverbQuestionBank).slice(0, 10);
  const activity: ProverbPuzzleSession = {
    id: crypto.randomUUID(),
    kind: "proverb-puzzle",
    participants,
    turnIndex: 0,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: context.session.name,
    prompt: "語句を正しい順番に並べて、ことわざを完成させましょう",
    entries: [],
    questions,
    questionIndex: 0,
    wordBoard: shuffledProverbBoard(questions[0]),
    solvedCount: 0,
    moves: 0,
  };
  await kv.set(
    proverbPuzzleDataKey(context.groupId),
    [...previous, activity].slice(-30),
  );
  return c.json({ activity });
});

app.post(`${root}/proverb-puzzles/invite`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが通知を送れます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const recipientNames = new Set<string>(
    Array.isArray(body.participants)
      ? body.participants.filter(
          (name: unknown): name is string =>
            typeof name === "string" &&
            name !== context.session.name &&
            memberNames.has(name),
        )
      : [],
  );
  if (!recipientNames.size) {
    return c.json(
      { error: "通知する参加者を1人以上選んでください。" },
      400,
    );
  }
  const notifiedCount = await sendPuzzleInvitations(
    context.groupId,
    context.session.name,
    recipientNames,
    "proverb",
  );
  return c.json({ notifiedCount, selectedCount: recipientNames.size });
});

app.post(`${root}/proverb-puzzles/:puzzleId/move`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const activities = await getProverbPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "この問題が見つかりません。" }, 404);
  }
  const activity = activities[index];
  if (activity.status !== "active") {
    return c.json({ error: "この遊びは終了しています。" }, 409);
  }
  if (activity.nextQuestionAt) {
    return c.json({ error: "次の問題を準備しています。" }, 409);
  }
  const currentName =
    activity.participants[activity.turnIndex % activity.participants.length];
  if (currentName !== context.session.name) {
    return c.json({ error: `今は${currentName}さんの番です。` }, 409);
  }
  const body = await c.req.json().catch(() => ({}));
  const first = Number(body.first);
  const second = Number(body.second);
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(second) ||
    first < 0 ||
    second < 0 ||
    first >= activity.wordBoard.length ||
    second >= activity.wordBoard.length ||
    first === second
  ) {
    return c.json({ error: "入れ替える2枚を選んでください。" }, 400);
  }
  const wordBoard = [...activity.wordBoard];
  [wordBoard[first], wordBoard[second]] = [wordBoard[second], wordBoard[first]];
  const question = activity.questions[activity.questionIndex];
  const solved = proverbComplete(wordBoard, question);
  const nextQuestionIndex = solved
    ? activity.questionIndex + 1
    : activity.questionIndex;
  const allComplete = nextQuestionIndex >= activity.questions.length;
  const next: ProverbPuzzleSession = {
    ...activity,
    wordBoard,
    questionIndex: activity.questionIndex,
    solvedCount: activity.solvedCount + (solved ? 1 : 0),
    moves: activity.moves + 1,
    nextQuestionAt: solved ? new Date().toISOString() : undefined,
    pendingQuestionIndex: solved ? nextQuestionIndex : undefined,
    pendingTurnIndex: solved
      ? (activity.turnIndex + 1) % activity.participants.length
      : undefined,
    turnIndex: solved
      ? activity.turnIndex
      : (activity.turnIndex + 1) % activity.participants.length,
  };
  activities[index] = next;
  await kv.set(proverbPuzzleDataKey(context.groupId), activities);
  return c.json({ activity: next, solved, allComplete });
});

app.post(`${root}/proverb-puzzles/:puzzleId/advance`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const activities = await getProverbPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "この問題が見つかりません。" }, 404);
  }
  const activity = activities[index];
  const currentQuestion = activity.questions[activity.questionIndex];
  const solvedBoard = proverbComplete(activity.wordBoard, currentQuestion);
  if (!activity.nextQuestionAt && !solvedBoard) {
    return c.json({ activity });
  }
  const canAdvance =
    activity.participants.includes(context.session.name) ||
    (await puzzleIsAdmin(context.groupId, context.session.name));
  if (!canAdvance) {
    return c.json({ error: "ゲーム参加者または管理者が次へ進めます。" }, 403);
  }
  const nextQuestionIndex =
    activity.pendingQuestionIndex ?? activity.questionIndex + 1;
  const complete = nextQuestionIndex >= activity.questions.length;
  const next: ProverbPuzzleSession = {
    ...activity,
    questionIndex: nextQuestionIndex,
    wordBoard: complete
      ? activity.wordBoard
      : shuffledProverbBoard(activity.questions[nextQuestionIndex]),
    status: complete ? "finished" : "active",
    turnIndex:
      activity.pendingTurnIndex ??
      (activity.turnIndex + 1) % activity.participants.length,
    nextQuestionAt: undefined,
    pendingQuestionIndex: undefined,
    pendingTurnIndex: undefined,
  };
  activities[index] = next;
  await kv.set(proverbPuzzleDataKey(context.groupId), activities);
  return c.json({ activity: next });
});

app.post(`${root}/proverb-puzzles/:puzzleId/skip`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが順番を送れます。" }, 403);
  }
  const activities = await getProverbPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "この問題が見つかりません。" }, 404);
  }
  const activity = activities[index];
  activities[index] = {
    ...activity,
    nextQuestionAt: undefined,
    pendingQuestionIndex: undefined,
    pendingTurnIndex: undefined,
    turnIndex: (activity.turnIndex + 1) % activity.participants.length,
  };
  await kv.set(proverbPuzzleDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.post(`${root}/proverb-puzzles/:puzzleId/finish`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) {
    return c.json({ error: context.error }, context.status);
  }
  const admin = await puzzleIsAdmin(context.groupId, context.session.name);
  const activities = await getProverbPuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) {
    return c.json({ error: "この問題が見つかりません。" }, 404);
  }
  if (
    !admin &&
    !(await participantMayEndPlay(
      context.groupId,
      context.session.name,
      activities[index].participants,
    ))
  ) {
    return c.json({ error: "管理者だけが終了できます。" }, 403);
  }
  activities[index] = {
    ...activities[index],
    status: "finished",
    ...(admin ? {} : { closeReason: "admin-away" as const }),
  };
  await kv.set(proverbPuzzleDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.get(`${root}/memory-matches/latest`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activity = (await getMemoryMatchSessions(context.groupId)).at(-1) ?? null;
  return c.json({ activity });
});

app.post(`${root}/memory-matches`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者が遊びを開始できます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const participants: string[] = Array.isArray(body.participants)
    ? [...new Set<string>(body.participants.filter(
        (name: unknown): name is string =>
          typeof name === "string" && memberNames.has(name),
      ))]
    : [];
  if (participants.length < 2) {
    return c.json({ error: "参加者を2人以上選んでください。" }, 400);
  }
  const previous = (await getMemoryMatchSessions(context.groupId)).map(
    (activity) =>
      activity.status === "active"
        ? { ...activity, status: "finished" as const }
        : activity,
  );
  const activity: MemoryMatchSession = {
    id: crypto.randomUUID(),
    kind: "memory-match",
    participants,
    turnIndex: 0,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: context.session.name,
    prompt: "同じ言葉のカードを2枚見つけましょう",
    entries: [],
    cards: createMemoryCards(),
    revealedIds: [],
    matchedIds: [],
    lastMismatchIds: [],
    nextTurnAt: undefined,
    pendingTurnIndex: undefined,
    matchesByName: Object.fromEntries(participants.map((name) => [name, 0])),
    attempts: 0,
  };
  await kv.set(
    memoryMatchDataKey(context.groupId),
    [...previous, activity].slice(-30),
  );
  return c.json({ activity });
});

app.post(`${root}/memory-matches/invite`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが通知を送れます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const recipientNames = new Set<string>(
    Array.isArray(body.participants)
      ? body.participants.filter(
          (name: unknown): name is string =>
            typeof name === "string" &&
            name !== context.session.name &&
            memberNames.has(name),
        )
      : [],
  );
  if (!recipientNames.size) {
    return c.json({ error: "通知する参加者を1人以上選んでください。" }, 400);
  }
  const notifiedCount = await sendPuzzleInvitations(
    context.groupId,
    context.session.name,
    recipientNames,
    "memory-match",
  );
  return c.json({ notifiedCount, selectedCount: recipientNames.size });
});

app.post(`${root}/memory-matches/:matchId/flip`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activities = await getMemoryMatchSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("matchId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  const activity = activities[index];
  if (activity.status !== "active") {
    return c.json({ error: "このゲームは終了しています。" }, 409);
  }
  const currentName =
    activity.participants[activity.turnIndex % activity.participants.length];
  if (currentName !== context.session.name) {
    return c.json({ error: `今は${currentName}さんの番です。` }, 409);
  }
  if (activity.nextTurnAt) {
    return c.json({ error: "カウントダウンが終わるまでお待ちください。" }, 409);
  }
  const body = await c.req.json().catch(() => ({}));
  const cardId = typeof body.cardId === "string" ? body.cardId : "";
  const card = activity.cards.find((item) => item.id === cardId);
  if (!card || activity.matchedIds.includes(cardId)) {
    return c.json({ error: "別のカードを選んでください。" }, 400);
  }
  const firstId = activity.revealedIds[0];
  if (firstId === cardId) {
    return c.json({ error: "もう1枚のカードを選んでください。" }, 400);
  }
  let next: MemoryMatchSession;
  if (!firstId) {
    next = {
      ...activity,
      revealedIds: [cardId],
      lastMismatchIds: [],
      lastMismatchAt: undefined,
      nextTurnAt: undefined,
      pendingTurnIndex: undefined,
    };
  } else {
    const first = activity.cards.find((item) => item.id === firstId)!;
    const matched = first.label === card.label;
    const matchedIds = matched
      ? [...activity.matchedIds, firstId, cardId]
      : activity.matchedIds;
    const complete = matchedIds.length === activity.cards.length;
    next = {
      ...activity,
      revealedIds: [],
      matchedIds,
      lastMismatchIds: [firstId, cardId],
      lastMismatchAt: new Date().toISOString(),
      matchesByName: matched
        ? {
            ...activity.matchesByName,
            [context.session.name]:
              (activity.matchesByName[context.session.name] ?? 0) + 1,
          }
        : activity.matchesByName,
      attempts: activity.attempts + 1,
      status: complete ? "finished" : "active",
      nextTurnAt: complete
        ? undefined
        : new Date(Date.now() + 5000).toISOString(),
      pendingTurnIndex: complete
        ? undefined
        : (activity.turnIndex + 1) % activity.participants.length,
    };
  }
  activities[index] = next;
  await kv.set(memoryMatchDataKey(context.groupId), activities);
  return c.json({ activity: next });
});

app.post(`${root}/memory-matches/:matchId/advance`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activities = await getMemoryMatchSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("matchId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  const activity = activities[index];
  if (
    !activity.nextTurnAt ||
    Date.now() < new Date(activity.nextTurnAt).getTime()
  ) {
    return c.json({ activity });
  }
  const next: MemoryMatchSession = {
    ...activity,
    turnIndex:
      activity.pendingTurnIndex ??
      (activity.turnIndex + 1) % activity.participants.length,
    revealedIds: [],
    lastMismatchIds: [],
    lastMismatchAt: undefined,
    nextTurnAt: undefined,
    pendingTurnIndex: undefined,
  };
  activities[index] = next;
  await kv.set(memoryMatchDataKey(context.groupId), activities);
  return c.json({ activity: next });
});

app.post(`${root}/memory-matches/:matchId/skip`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが順番を送れます。" }, 403);
  }
  const activities = await getMemoryMatchSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("matchId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  const activity = activities[index];
  activities[index] = {
    ...activity,
    revealedIds: [],
    lastMismatchIds: [],
    lastMismatchAt: undefined,
    nextTurnAt: undefined,
    pendingTurnIndex: undefined,
    turnIndex: (activity.turnIndex + 1) % activity.participants.length,
  };
  await kv.set(memoryMatchDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.post(`${root}/memory-matches/:matchId/finish`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const admin = await puzzleIsAdmin(context.groupId, context.session.name);
  const activities = await getMemoryMatchSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("matchId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  if (
    !admin &&
    !(await participantMayEndPlay(
      context.groupId,
      context.session.name,
      activities[index].participants,
    ))
  ) {
    return c.json({ error: "管理者だけが終了できます。" }, 403);
  }
  activities[index] = {
    ...activities[index],
    status: "finished",
    ...(admin ? {} : { closeReason: "admin-away" as const }),
  };
  await kv.set(memoryMatchDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.get(`${root}/picture-puzzles/latest`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activity =
    (await getPicturePuzzleSessions(context.groupId)).at(-1) ?? null;
  return c.json({ activity });
});

app.post(`${root}/picture-puzzles`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者が遊びを開始できます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const participants: string[] = Array.isArray(body.participants)
    ? [
        ...new Set<string>(
          body.participants.filter(
            (name: unknown): name is string =>
              typeof name === "string" && memberNames.has(name),
          ),
        ),
      ]
    : [];
  if (participants.length < 2) {
    return c.json({ error: "参加者を2人以上選んでください。" }, 400);
  }

  const previous = (await getPicturePuzzleSessions(context.groupId)).map(
    (activity) =>
      activity.status === "active"
        ? { ...activity, status: "finished" as const }
        : activity,
  );
  const activity: PicturePuzzleSession = {
    id: crypto.randomUUID(),
    kind: "picture-puzzle",
    participants,
    turnIndex: 0,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: context.session.name,
    prompt: "同じ写真を完成させて、タイムを競いましょう",
    entries: [],
    photoIndex: Math.floor(Math.random() * 5),
    board: shuffledPicturePuzzleBoard(),
    scores: {},
  };
  await kv.set(
    picturePuzzleDataKey(context.groupId),
    [...previous, activity].slice(-30),
  );
  return c.json({ activity });
});

app.post(`${root}/picture-puzzles/invite`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  if (!(await puzzleIsAdmin(context.groupId, context.session.name))) {
    return c.json({ error: "管理者だけが通知を送れます。" }, 403);
  }
  const body = await c.req.json().catch(() => ({}));
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  const memberNames = new Set(members.map((member) => member.name));
  const recipientNames = new Set<string>(
    Array.isArray(body.participants)
      ? body.participants.filter(
          (name: unknown): name is string =>
            typeof name === "string" &&
            name !== context.session.name &&
            memberNames.has(name),
        )
      : [],
  );
  if (!recipientNames.size) {
    return c.json({ error: "通知する参加者を1人以上選んでください。" }, 400);
  }
  const notifiedCount = await sendPuzzleInvitations(
    context.groupId,
    context.session.name,
    recipientNames,
    "picture-puzzle",
  );
  return c.json({ notifiedCount, selectedCount: recipientNames.size });
});

app.post(`${root}/picture-puzzles/:puzzleId/join`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activities = await getPicturePuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  const activity = activities[index];
  if (activity.participants.includes(context.session.name)) {
    return c.json({ activity });
  }
  if (activity.status !== "active") {
    return c.json({ error: "このゲームは終了しています。" }, 409);
  }
  const members =
    ((await kv.get(memberDataKey(context.groupId))) as
      | Array<{ name: string }>
      | undefined) ?? [];
  if (!members.some((member) => member.name === context.session.name)) {
    return c.json({ error: "このグループのメンバーではありません。" }, 403);
  }
  const updated: PicturePuzzleSession = {
    ...activity,
    participants: [...activity.participants, context.session.name],
  };
  activities[index] = updated;
  await kv.set(picturePuzzleDataKey(context.groupId), activities);
  return c.json({ activity: updated });
});

app.post(`${root}/picture-puzzles/:puzzleId/complete`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const activities = await getPicturePuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  const activity = activities[index];
  if (!activity.participants.includes(context.session.name)) {
    return c.json({ error: "このゲームの参加者ではありません。" }, 403);
  }
  if (activity.scores[context.session.name] !== undefined) {
    return c.json({ activity });
  }
  if (activity.status !== "active") {
    return c.json({ error: "このゲームは終了しています。" }, 409);
  }

  const body = await c.req.json().catch(() => ({}));
  const seconds = Number(body.seconds);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86400) {
    return c.json({ error: "タイムを正しく読み取れませんでした。" }, 400);
  }
  const hintCount = Number.isInteger(Number(body.hints))
    ? Math.min(Math.max(Number(body.hints), 0), 1000)
    : 0;
  const scores = { ...activity.scores, [context.session.name]: seconds };
  const hints = { ...(activity.hints ?? {}), [context.session.name]: hintCount };
  const complete = activity.participants.every(
    (name) => scores[name] !== undefined,
  );
  const updated: PicturePuzzleSession = {
    ...activity,
    scores,
    hints,
    status: complete ? "finished" : "active",
  };
  activities[index] = updated;
  await kv.set(picturePuzzleDataKey(context.groupId), activities);
  return c.json({ activity: updated });
});

app.post(`${root}/picture-puzzles/:puzzleId/finish`, async (c) => {
  const context = await puzzleRequestContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const admin = await puzzleIsAdmin(context.groupId, context.session.name);
  const activities = await getPicturePuzzleSessions(context.groupId);
  const index = activities.findIndex(
    (activity) => activity.id === c.req.param("puzzleId"),
  );
  if (index < 0) return c.json({ error: "このゲームが見つかりません。" }, 404);
  if (
    !admin &&
    !(await participantMayEndPlay(
      context.groupId,
      context.session.name,
      activities[index].participants,
    ))
  ) {
    return c.json({ error: "管理者だけが終了できます。" }, 403);
  }
  activities[index] = {
    ...activities[index],
    status: "finished",
    ...(admin ? {} : { closeReason: "admin-away" as const }),
  };
  await kv.set(picturePuzzleDataKey(context.groupId), activities);
  return c.json({ activity: activities[index] });
});

app.post(`${root}/voice/token`, async (c) => {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return c.json({ error: "もう一度参加してください。" }, 401);
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return c.json({ error: "このグループには参加していません。" }, 403);
  }
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) {
    return c.json({ error: "音声通話の設定が完了していません。" }, 503);
  }
  const { AccessToken, RoomServiceClient } = await import(
    "npm:livekit-server-sdk@2"
  );
  try {
    const roomClient = new RoomServiceClient(
      url.replace(/^wss:/, "https:").replace(/^ws:/, "http:"),
      apiKey,
      apiSecret,
    );
    const members = await roomClient.listParticipants(`sawakai-${groupId}`);
    const alreadyIn = members.some(
      (member) => member.identity === `${groupId}:${session.name}`,
    );
    if (!alreadyIn && members.length >= voiceMaxMembers) {
      return c.json(
        { error: `通話は${voiceMaxMembers}人までです。満員のため参加できません。` },
        409,
      );
    }
  } catch (error) {
    console.log("voice participant check skipped", error);
  }
  const token = new AccessToken(apiKey, apiSecret, {
    identity: `${groupId}:${session.name}`,
    name: session.name,
    ttl: 60 * 60,
  });
  token.addGrant({
    room: `sawakai-${groupId}`,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canUpdateOwnMetadata: true,
  });
  return c.json({ token: await token.toJwt(), url });
});

// ---- 1対1通話 ----
type DmStatus =
  | "ringing"
  | "active"
  | "ended"
  | "missed"
  | "rejected"
  | "busy";
type DmCall = {
  id: string;
  groupId: string;
  caller: string;
  callee: string;
  status: DmStatus;
  createdAt: number;
  answeredAt?: number;
  endedAt?: number;
  heartbeat: Record<string, number>;
  missedSeen?: boolean;
};
const dmRingSeconds = 30;
const dmRingPushTtlSeconds = 180;
const dmStaleSeconds = 20;
const dmLimitSeconds = 180;
const dmLimitGraceSeconds = 3;
const dmDailyCallLimit = 3;
const dmTokenTtlSeconds = dmLimitSeconds + 60;
const dmDayKey = (time: number) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(
    new Date(time),
  );
const attendanceKey = (groupId: string) => `sawakai:attendance:${groupId}`;
const attendancePresentMs = 60_000;

async function readAttendance(groupId: string): Promise<Record<string, number>> {
  const stored = await kv.get(attendanceKey(groupId));
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
  const times: Record<string, number> = {};
  for (const [name, at] of Object.entries(stored as Record<string, unknown>)) {
    const time = Number(at);
    if (Number.isFinite(time)) times[name] = time;
  }
  return times;
}

function attendanceParticipation(
  at: number | undefined,
  now: number,
): "participating" | "not_participating" | null {
  if (at === undefined || !Number.isFinite(at)) return null;
  if (now - at <= attendancePresentMs) return "participating";
  if (dmDayKey(at) === dmDayKey(now)) return "not_participating";
  return null;
}
// 実際に話した発信だけを、日本時間の日付ごとに数える
const dmCallsLeftToday = (calls: DmCall[], name: string, now: number) => {
  const today = dmDayKey(now);
  const used = calls.filter(
    (call) =>
      call.caller === name &&
      call.answeredAt !== undefined &&
      dmDayKey(call.answeredAt) === today,
  ).length;
  return Math.max(0, dmDailyCallLimit - used);
};
const dmHistoryLimit = 30;
const dmStoreLimit = 300;
const dmCallsKey = (groupId: string) => `sawakai:dm:calls:${groupId}`;
const dmActiveKey = (name: string) => `sawakai:dm:active:${name}`;
const dmPresenceKey = (groupId: string, name: string) =>
  `sawakai:dm:presence:${groupId}:${name}`;
const dmPresenceFreshMs = 15_000;
const dmPresenceWriteIntervalMs = 8_000;
const dmIsLive = (call: DmCall) =>
  call.status === "ringing" || call.status === "active";

// 応答なし・通信途切れの通話を自動で終了させる
function dmSettle(call: DmCall, now: number): DmCall {
  if (call.status === "ringing" && now - call.createdAt > dmRingSeconds * 1000) {
    return { ...call, status: "missed", endedAt: now };
  }
  if (call.status === "active") {
    const base = call.answeredAt ?? call.createdAt;
    if (now - base > (dmLimitSeconds + dmLimitGraceSeconds) * 1000) {
      return { ...call, status: "ended", endedAt: now };
    }
    const stale = [call.caller, call.callee].some(
      (name) => now - (call.heartbeat[name] ?? base) > dmStaleSeconds * 1000,
    );
    if (stale) return { ...call, status: "ended", endedAt: now };
  }
  return call;
}

async function dmPush(call: DmCall, kind: "ring" | "missed") {
  try {
    const time = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(call.createdAt));
    await sendPushNotifications(call.groupId, call.caller, "", false, {
      recipientNames: new Set([call.callee]),
      title:
        kind === "ring"
          ? `${call.caller}さんから電話です`
          : `${call.caller}さんから電話がありました`,
      body:
        kind === "ring"
          ? "タップして茶話会を開き、電話に出てください。"
          : `${time}の電話に出られませんでした。`,
      tag: kind === "ring" ? `dm-${call.id}` : `dm-missed-${call.id}`,
      fixedBody: true,
      ttlSeconds: kind === "ring" ? dmRingPushTtlSeconds : 60 * 60 * 24,
      urgent: kind === "ring",
      bypassQuietHours: true,
      eventAt: kind === "ring" ? call.createdAt : call.endedAt ?? Date.now(),
    });
  } catch {
    console.warn("Call push notification failed");
  }
}

// 時間切れの通話は、端末側の操作に頼らずサーバーからも切断する
async function dmCloseRoom(callId: string) {
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) return;
  try {
    const { RoomServiceClient } = await import("npm:livekit-server-sdk@2");
    const roomClient = new RoomServiceClient(
      url.replace(/^wss:/, "https:").replace(/^ws:/, "http:"),
      apiKey,
      apiSecret,
    );
    await roomClient.deleteRoom(`sawakai-dm-${callId}`);
  } catch {
    console.warn("Could not close direct call room");
  }
}

async function dmLoadCalls(groupId: string): Promise<DmCall[]> {
  const stored = ((await kv.get(dmCallsKey(groupId))) as DmCall[] | undefined) ?? [];
  const now = Date.now();
  let changed = false;
  const newlyMissed: DmCall[] = [];
  const newlyEnded: DmCall[] = [];
  const settled = stored.map((call) => {
    const next = dmSettle(call, now);
    if (next !== call) {
      changed = true;
      if (call.status === "ringing" && next.status === "missed") {
        newlyMissed.push(next);
      }
      if (call.status === "active" && next.status === "ended") {
        newlyEnded.push(next);
      }
    }
    return next;
  });
  if (changed) {
    await kv.set(dmCallsKey(groupId), settled);
    for (const call of settled) {
      if (!dmIsLive(call)) await dmClearActive(call);
    }
    for (const call of newlyEnded) await dmCloseRoom(call.id);
    for (const call of newlyMissed) await notifyMissedCall(call);
  }
  return settled;
}

function directCallAttentionFor(calls: DmCall[], name: string, now: number) {
  const settled = calls.map((call) => dmSettle(call, now));
  const missed = settled.filter(
    (call) =>
      call.callee === name && call.status === "missed" && !call.missedSeen,
  );
  const ringing = settled.some(
    (call) => call.callee === name && call.status === "ringing",
  );
  return missed.slice(-5).length + (ringing ? 1 : 0);
}

async function notifyMissedCall(call: DmCall) {
  const claimKey = `sawakai:dm:missed-push:${call.id}`;
  if (await kv.get(claimKey)) return;
  await kv.set(claimKey, Date.now());
  await dmPush(call, "missed");
}

function scheduleDirectCallFollowUp(groupId: string) {
  const task = new Promise((resolve) =>
    setTimeout(resolve, (dmRingSeconds + 2) * 1000),
  )
    .then(() => dmLoadCalls(groupId))
    .catch(() => {
      console.warn("Could not settle a direct call after ringing");
    });
  const runtime = (
    globalThis as {
      EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
    }
  ).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(task);
}

async function dmSaveCalls(groupId: string, calls: DmCall[]) {
  await kv.set(dmCallsKey(groupId), calls.slice(-dmStoreLimit));
}

async function dmClearActive(call: DmCall) {
  for (const name of [call.caller, call.callee]) {
    const active = (await kv.get(dmActiveKey(name))) as
      | { callId: string }
      | undefined;
    if (active?.callId === call.id) await kv.del(dmActiveKey(name));
  }
}

async function dmLiveCallFor(name: string): Promise<DmCall | null> {
  const active = (await kv.get(dmActiveKey(name))) as
    | { callId: string; groupId: string }
    | undefined;
  if (!active) return null;
  const call = (await dmLoadCalls(active.groupId)).find(
    (item) => item.id === active.callId,
  );
  if (call && dmIsLive(call)) return call;
  await kv.del(dmActiveKey(name));
  return null;
}

async function dmInGroupVoice(groupId: string, name: string): Promise<boolean> {
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) return false;
  try {
    const { RoomServiceClient } = await import("npm:livekit-server-sdk@2");
    const roomClient = new RoomServiceClient(
      url.replace(/^wss:/, "https:").replace(/^ws:/, "http:"),
      apiKey,
      apiSecret,
    );
    const members = await roomClient.listParticipants(`sawakai-${groupId}`);
    return members.some((member) => member.identity === `${groupId}:${name}`);
  } catch {
    return false;
  }
}

async function dmGroupVoiceParticipants(
  groupId: string,
): Promise<Set<string>> {
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) return new Set();
  try {
    const { RoomServiceClient } = await import("npm:livekit-server-sdk@2");
    const roomClient = new RoomServiceClient(
      url.replace(/^wss:/, "https:").replace(/^ws:/, "http:"),
      apiKey,
      apiSecret,
    );
    const participants = await roomClient.listParticipants(`sawakai-${groupId}`);
    const prefix = `${groupId}:`;
    return new Set(
      participants
        .map((participant) => participant.identity)
        .filter((identity) => identity.startsWith(prefix))
        .map((identity) => identity.slice(prefix.length)),
    );
  } catch {
    console.warn("Could not check group voice participants for call availability");
    return new Set();
  }
}

async function getGroupCallStatuses(
  groupId: string,
  members: Member[],
): Promise<Map<string, "available" | "busy" | "offline">> {
  const now = Date.now();
  const inGroupVoice = await dmGroupVoiceParticipants(groupId);
  const statuses = await Promise.all(
    members.map(async (member) => {
      const lastPoll = Number(
        (await kv.get(dmPresenceKey(groupId, member.name))) ?? 0,
      );
      if (!Number.isFinite(lastPoll) || now - lastPoll > dmPresenceFreshMs) {
        return [member.name, "offline"] as const;
      }
      const directCall = await dmLiveCallFor(member.name);
      if (directCall) return [member.name, "busy"] as const;
      return [
        member.name,
        inGroupVoice.has(member.name) ? "busy" : "available",
      ] as const;
    }),
  );
  return new Map(statuses);
}

async function everyAdminIsOffline(groupId: string): Promise<boolean> {
  const group = (await getGroups()).find((item) => item.id === groupId);
  const adminNames = group?.adminNames ?? [];
  if (!adminNames.length) return false;
  const statuses = await getGroupCallStatuses(groupId, await getMembers(groupId));
  return adminNames.every(
    (name) => (statuses.get(name) ?? "offline") === "offline",
  );
}

async function participantMayEndPlay(
  groupId: string,
  name: string,
  participants: string[],
): Promise<boolean> {
  return participants.includes(name) && (await everyAdminIsOffline(groupId));
}

function dmView(call: DmCall, me: string) {
  const outgoing = call.caller === me;
  return {
    id: call.id,
    groupId: call.groupId,
    peer: outgoing ? call.callee : call.caller,
    direction: outgoing ? "outgoing" : "incoming",
    status: call.status,
    createdAt: call.createdAt,
    answeredAt: call.answeredAt ?? null,
    durationSec:
      call.answeredAt && call.endedAt
        ? Math.max(0, Math.round((call.endedAt - call.answeredAt) / 1000))
        : 0,
  };
}

async function dmContext(c: any) {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return { error: "もう一度参加してください。", status: 401 as const };
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return { error: "このグループには参加していません。", status: 403 as const };
  }
  return { session, groupId };
}

app.post(`${root}/dm/call`, async (c) => {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const body = await c.req.json().catch(() => ({}));
  const to = typeof body.to === "string" ? body.to : "";
  if (!to || to === session.name) {
    return c.json({ error: "通話する相手を選んでください。" }, 400);
  }
  const members = await getMembers(groupId);
  if (!members.some((member) => member.name === to)) {
    return c.json({ error: "同じグループの人にだけ電話できます。" }, 403);
  }
  if (
    (await dmLiveCallFor(session.name)) ||
    (await dmInGroupVoice(groupId, session.name))
  ) {
    return c.json(
      { error: "すでに通話中です。先に今の通話を終えてください。" },
      409,
    );
  }
  const now = Date.now();
  const calls = await dmLoadCalls(groupId);
  if (dmCallsLeftToday(calls, session.name, now) <= 0) {
    return c.json(
      {
        error: `今日は電話をかけられる回数（${dmDailyCallLimit}回）を使いました。また明日おかけください。`,
        callsLeft: 0,
      },
      429,
    );
  }
  const busy =
    (await dmLiveCallFor(to)) || (await dmInGroupVoice(groupId, to));
  const call: DmCall = {
    id: crypto.randomUUID(),
    groupId,
    caller: session.name,
    callee: to,
    status: busy ? "busy" : "ringing",
    createdAt: now,
    endedAt: busy ? now : undefined,
    heartbeat: {},
  };
  await dmSaveCalls(groupId, [...calls, call]);
  if (busy) {
    return c.json(
      {
        busy: true,
        error: `${to}さんは今、通話中です。しばらくしてからもう一度おかけください。`,
        call: dmView(call, session.name),
      },
      409,
    );
  }
  const active = { callId: call.id, groupId };
  await kv.set(dmActiveKey(session.name), active);
  await kv.set(dmActiveKey(to), active);
  await dmPush(call, "ring");
  scheduleDirectCallFollowUp(groupId);
  return c.json({ call: dmView(call, session.name) });
});

app.get(`${root}/dm/poll`, async (c) => {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const presenceKey = dmPresenceKey(groupId, session.name);
  const previousPoll = Number((await kv.get(presenceKey)) ?? 0);
  if (
    !Number.isFinite(previousPoll) ||
    Date.now() - previousPoll >= dmPresenceWriteIntervalMs
  ) {
    await kv.set(presenceKey, Date.now());
  }
  const calls = await dmLoadCalls(groupId);
  const now = Date.now();
  const watchId = c.req.query("watch");
  let changed = false;
  const next = calls.map((call) => {
    if (call.status === "active" && (call.caller === session.name || call.callee === session.name)) {
      changed = true;
      return { ...call, heartbeat: { ...call.heartbeat, [session.name]: now } };
    }
    return call;
  });
  if (changed) await dmSaveCalls(groupId, next);
  const incoming = next.find(
    (call) => call.callee === session.name && call.status === "ringing",
  );
  const watched = watchId ? next.find((call) => call.id === watchId) : undefined;
  const missed = next
    .filter(
      (call) =>
        call.callee === session.name && call.status === "missed" && !call.missedSeen,
    )
    .slice(-5);
  return c.json({
    serverNow: now,
    limitSec: dmLimitSeconds,
    callsLeft: dmCallsLeftToday(next, session.name, now),
    incoming: incoming ? dmView(incoming, session.name) : null,
    watched:
      watched &&
      (watched.caller === session.name || watched.callee === session.name)
        ? dmView(watched, session.name)
        : null,
    missed: missed.map((call) => dmView(call, session.name)),
  });
});

app.get(`${root}/dm/history`, async (c) => {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const calls = (await dmLoadCalls(groupId))
    .filter((call) => call.caller === session.name || call.callee === session.name)
    .slice(-dmHistoryLimit)
    .reverse();
  return c.json({ calls: calls.map((call) => dmView(call, session.name)) });
});

app.post(`${root}/dm/seen`, async (c) => {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const body = await c.req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.ids) ? body.ids : [];
  const calls = await dmLoadCalls(groupId);
  await dmSaveCalls(
    groupId,
    calls.map((call) =>
      call.callee === session.name && ids.includes(call.id)
        ? { ...call, missedSeen: true }
        : call,
    ),
  );
  return c.json({ ok: true });
});

async function dmAction(
  c: any,
  action: "accept" | "reject" | "cancel" | "end",
) {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const calls = await dmLoadCalls(groupId);
  const index = calls.findIndex((call) => call.id === c.req.param("id"));
  const call = calls[index];
  if (
    !call ||
    (call.caller !== session.name && call.callee !== session.name)
  ) {
    return c.json({ error: "この通話が見つかりません。" }, 404);
  }
  const now = Date.now();
  let updated = call;
  if (action === "accept") {
    if (call.callee !== session.name || call.status !== "ringing") {
      return c.json({ error: "この電話はもう終了しています。" }, 409);
    }
    updated = {
      ...call,
      status: "active",
      answeredAt: now,
      heartbeat: { [call.caller]: now, [call.callee]: now },
    };
  } else if (action === "reject") {
    if (call.callee === session.name && call.status === "ringing") {
      updated = { ...call, status: "rejected", endedAt: now };
    }
  } else if (action === "cancel") {
    if (call.caller === session.name && call.status === "ringing") {
      updated = { ...call, status: "missed", endedAt: now };
    }
  } else if (dmIsLive(call)) {
    updated = {
      ...call,
      status: call.status === "ringing" ? "missed" : "ended",
      endedAt: now,
    };
  }
  calls[index] = updated;
  await dmSaveCalls(groupId, calls);
  if (!dmIsLive(updated)) await dmClearActive(updated);
  if (call.status === "ringing" && updated.status === "missed") {
    await notifyMissedCall(updated);
  }
  return c.json({ call: dmView(updated, session.name) });
}

app.post(`${root}/dm/:id/accept`, (c) => dmAction(c, "accept"));
app.post(`${root}/dm/:id/reject`, (c) => dmAction(c, "reject"));
app.post(`${root}/dm/:id/cancel`, (c) => dmAction(c, "cancel"));
app.post(`${root}/dm/:id/end`, (c) => dmAction(c, "end"));

app.post(`${root}/dm/:id/token`, async (c) => {
  const context = await dmContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const { session, groupId } = context;
  const call = (await dmLoadCalls(groupId)).find(
    (item) => item.id === c.req.param("id"),
  );
  if (
    !call ||
    call.status !== "active" ||
    (call.caller !== session.name && call.callee !== session.name)
  ) {
    return c.json({ error: "この通話は終了しています。" }, 409);
  }
  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) {
    return c.json({ error: "音声通話の設定が完了していません。" }, 503);
  }
  const { AccessToken } = await import("npm:livekit-server-sdk@2");
  const token = new AccessToken(apiKey, apiSecret, {
    identity: `dm:${call.id}:${session.name}`,
    name: session.name,
    ttl: dmTokenTtlSeconds,
  });
  token.addGrant({
    room: `sawakai-dm-${call.id}`,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
  });
  return c.json({ token: await token.toJwt(), url });
});

const voiceMaxMembers = 6;
const voiceGameQuestionCount = 5;
const voiceGameSeconds = 30;
type VoiceGameState = {
  id: string;
  status: "playing" | "finished";
  phase: "question" | "reveal";
  startedBy: string;
  index: number;
  questionStartedAt: number;
  questions: BrainQuestion[];
  answers: Record<string, number>;
  scores: Record<string, number>;
  updatedAt: number;
};
const voiceGameKey = (groupId: string) => `sawakai:voice-game:${groupId}`;

function shuffled<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pickVoiceGameQuestions(): BrainQuestion[] {
  const pool = [
    ...safetyBrainQuestionBank,
    ...Object.values(brainQuestionBank).flat(),
  ].filter((question) => question.choices.length >= 2);
  return shuffled(pool)
    .slice(0, voiceGameQuestionCount)
    .map((question) => {
      const order = shuffled(question.choices.map((_, index) => index));
      return {
        ...question,
        choices: order.map((index) => question.choices[index]),
        correctIndex: order.indexOf(question.correctIndex),
      };
    });
}

// 時間切れなら自動で答え合わせの状態へ進める
function settleVoiceGame(state: VoiceGameState): VoiceGameState {
  if (
    state.status === "playing" &&
    state.phase === "question" &&
    Date.now() - state.questionStartedAt >= (voiceGameSeconds + 2) * 1000
  ) {
    return revealVoiceGame(state);
  }
  return state;
}

function revealVoiceGame(state: VoiceGameState): VoiceGameState {
  if (state.phase === "reveal") return state;
  const correct = state.questions[state.index].correctIndex;
  const scores = { ...state.scores };
  for (const [name, choice] of Object.entries(state.answers)) {
    if (choice === correct) scores[name] = (scores[name] ?? 0) + 1;
  }
  return { ...state, phase: "reveal", scores, updatedAt: Date.now() };
}

function publicVoiceGame(state: VoiceGameState) {
  const hide = state.status === "playing" && state.phase === "question";
  return {
    ...state,
    seconds: voiceGameSeconds,
    serverNow: Date.now(),
    questions: state.questions.map((question, index) =>
      hide && index === state.index
        ? { ...question, correctIndex: -1, explanation: "" }
        : index > state.index
          ? { ...question, correctIndex: -1, explanation: "" }
          : question,
    ),
  };
}

async function voiceGameContext(c: any) {
  const session = await getSession(c.req.header("X-Session-Token"));
  if (!session) return { error: "もう一度参加してください。", status: 401 as const };
  const groupId = await requestedGroupId(c.req.header("X-Group-Id"), session);
  if (!groupId) {
    return { error: "このグループには参加していません。", status: 403 as const };
  }
  return { session, groupId };
}

async function loadVoiceGame(groupId: string): Promise<VoiceGameState | null> {
  const stored = (await kv.get(voiceGameKey(groupId))) as VoiceGameState | null;
  if (!stored) return null;
  const settled = settleVoiceGame(stored);
  if (settled !== stored) await kv.set(voiceGameKey(groupId), settled);
  return settled;
}

app.get(`${root}/voice/game`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const state = await loadVoiceGame(context.groupId);
  return c.json({ game: state ? publicVoiceGame(state) : null });
});

app.post(`${root}/voice/game/start`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const current = await loadVoiceGame(context.groupId);
  if (current && current.status === "playing") {
    return c.json({ game: publicVoiceGame(current) });
  }
  const state: VoiceGameState = {
    id: crypto.randomUUID(),
    status: "playing",
    phase: "question",
    startedBy: context.session.name,
    index: 0,
    questionStartedAt: Date.now(),
    questions: pickVoiceGameQuestions(),
    answers: {},
    scores: {},
    updatedAt: Date.now(),
  };
  await kv.set(voiceGameKey(context.groupId), state);
  return c.json({ game: publicVoiceGame(state) });
});

app.post(`${root}/voice/game/answer`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const body = await c.req.json().catch(() => ({}));
  const state = await loadVoiceGame(context.groupId);
  if (!state || state.status !== "playing" || state.phase !== "question") {
    return c.json({ game: state ? publicVoiceGame(state) : null });
  }
  const choice = Number(body.choice);
  const question = state.questions[state.index];
  const name = context.session.name;
  if (
    body.index === state.index &&
    Number.isInteger(choice) &&
    choice >= 0 &&
    choice < question.choices.length &&
    state.answers[name] === undefined
  ) {
    state.answers = { ...state.answers, [name]: choice };
    state.updatedAt = Date.now();
    await kv.set(voiceGameKey(context.groupId), state);
  }
  return c.json({ game: publicVoiceGame(state) });
});

app.post(`${root}/voice/game/reveal`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const body = await c.req.json().catch(() => ({}));
  const state = await loadVoiceGame(context.groupId);
  if (!state) return c.json({ game: null });
  if (
    state.status === "playing" &&
    state.phase === "question" &&
    body.index === state.index
  ) {
    const next = revealVoiceGame(state);
    await kv.set(voiceGameKey(context.groupId), next);
    return c.json({ game: publicVoiceGame(next) });
  }
  return c.json({ game: publicVoiceGame(state) });
});

app.post(`${root}/voice/game/next`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const body = await c.req.json().catch(() => ({}));
  const state = await loadVoiceGame(context.groupId);
  if (!state) return c.json({ game: null });
  if (
    state.status === "playing" &&
    state.phase === "reveal" &&
    body.index === state.index
  ) {
    const last = state.index + 1 >= state.questions.length;
    const next: VoiceGameState = last
      ? { ...state, status: "finished", updatedAt: Date.now() }
      : {
          ...state,
          index: state.index + 1,
          phase: "question",
          answers: {},
          questionStartedAt: Date.now(),
          updatedAt: Date.now(),
        };
    await kv.set(voiceGameKey(context.groupId), next);
    return c.json({ game: publicVoiceGame(next) });
  }
  return c.json({ game: publicVoiceGame(state) });
});

app.post(`${root}/voice/game/end`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  await kv.del(voiceGameKey(context.groupId));
  return c.json({ game: null });
});

const voiceWordRounds = 6;
const voiceWordBank: { category: string; words: string[] }[] = [
  { category: "食べ物", words: ["おにぎり", "カレーライス", "天ぷら", "すき焼き", "たい焼き", "みそ汁", "納豆", "ラーメン", "おでん", "どら焼き"] },
  { category: "動物", words: ["ぞう", "きりん", "ペンギン", "うさぎ", "たぬき", "カメ", "ひつじ", "イルカ", "ふくろう", "パンダ"] },
  { category: "季節・行事", words: ["お正月", "桜", "花火", "紅葉", "七夕", "こたつ", "ひなまつり", "お月見", "すいか", "雪だるま"] },
  { category: "暮らしの道具", words: ["傘", "電子レンジ", "ほうき", "やかん", "めがね", "くつ下", "せんたく機", "ハサミ", "座布団", "こたつ"] },
  { category: "乗り物・場所", words: ["新幹線", "自転車", "東京タワー", "富士山", "温泉", "動物園", "駅", "郵便局", "公園", "病院"] },
];
type VoiceWordState = {
  id: string;
  status: "playing" | "finished";
  host: string;
  round: number;
  word: string;
  category: string;
  usedWords: string[];
  scores: Record<string, number>;
  updatedAt: number;
};
const voiceWordKey = (groupId: string) => `sawakai:voice-word:${groupId}`;

function pickVoiceWord(used: string[]) {
  const all = voiceWordBank.flatMap((entry) =>
    entry.words.map((word) => ({ category: entry.category, word })),
  );
  const fresh = all.filter((entry) => !used.includes(entry.word));
  const pool = fresh.length > 0 ? fresh : all;
  return pool[Math.floor(Math.random() * pool.length)];
}

function publicVoiceWord(state: VoiceWordState, name: string) {
  const isHost = state.host === name;
  return {
    id: state.id,
    status: state.status,
    host: state.host,
    round: state.round,
    maxRounds: voiceWordRounds,
    category: state.category,
    word: isHost && state.status === "playing" ? state.word : undefined,
    scores: state.scores,
    updatedAt: state.updatedAt,
  };
}

function cleanVoiceNames(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === "string"))].slice(0, voiceMaxMembers)
    : [];
}

app.get(`${root}/voice/word`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const state = (await kv.get(voiceWordKey(context.groupId))) as VoiceWordState | null;
  return c.json({ game: state ? publicVoiceWord(state, context.session.name) : null });
});

app.post(`${root}/voice/word/start`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const key = voiceWordKey(context.groupId);
  const current = (await kv.get(key)) as VoiceWordState | null;
  if (current && current.status === "playing") {
    return c.json({ game: publicVoiceWord(current, context.session.name) });
  }
  const picked = pickVoiceWord([]);
  const state: VoiceWordState = {
    id: crypto.randomUUID(),
    status: "playing",
    host: context.session.name,
    round: 1,
    word: picked.word,
    category: picked.category,
    usedWords: [picked.word],
    scores: {},
    updatedAt: Date.now(),
  };
  await kv.set(key, state);
  return c.json({ game: publicVoiceWord(state, context.session.name) });
});

// 出題者の操作: correct=正解した人を選ぶ / pass=お題を変える / skip=出題者を交代
app.post(`${root}/voice/word/action`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const me = context.session.name;
  const key = voiceWordKey(context.groupId);
  const state = (await kv.get(key)) as VoiceWordState | null;
  if (!state || state.status !== "playing") return c.json({ game: null });
  if (state.host !== me) {
    return c.json({ game: publicVoiceWord(state, me) });
  }
  const body = await c.req.json().catch(() => ({}));
  const names = cleanVoiceNames(body.names);
  const scores = { ...state.scores };
  let next: VoiceWordState = { ...state, updatedAt: Date.now() };

  if (body.action === "pass") {
    const picked = pickVoiceWord(state.usedWords);
    next = { ...next, word: picked.word, category: picked.category, usedWords: [...state.usedWords, picked.word] };
  } else if (body.action === "correct" || body.action === "skip") {
    if (body.action === "correct") {
      const winner = typeof body.winner === "string" ? body.winner : "";
      if (!winner || winner === me || !names.includes(winner)) {
        return c.json({ game: publicVoiceWord(state, me) });
      }
      scores[winner] = (scores[winner] ?? 0) + 1;
      scores[me] = (scores[me] ?? 0) + 1;
    }
    if (state.round >= voiceWordRounds) {
      next = { ...next, scores, status: "finished" };
    } else {
      const order = names.includes(me) ? names : [me, ...names];
      const nextHost = order[(order.indexOf(me) + 1) % order.length];
      const picked = pickVoiceWord(state.usedWords);
      next = {
        ...next,
        scores,
        host: nextHost,
        round: state.round + 1,
        word: picked.word,
        category: picked.category,
        usedWords: [...state.usedWords, picked.word],
      };
    }
  }
  await kv.set(key, next);
  return c.json({ game: publicVoiceWord(next, me) });
});

app.post(`${root}/voice/word/end`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  await kv.del(voiceWordKey(context.groupId));
  return c.json({ game: null });
});

const voiceTurnSeconds = 10;
const voiceTurnLaps = 3;
const voiceTurnThemes = ["赤いもの", "丸いもの", "春に見るもの", "台所にあるもの", "果物", "甘いもの", "乗り物", "動物", "夏のもの", "秋のもの", "冬のもの", "町にあるお店"];
const voiceShiritoriStarts = ["りんご", "さくら", "たまご", "みかん", "ひまわり", "でんしゃ"];
type VoiceTurnState = {
  id: string;
  status: "playing" | "finished";
  mode: "shiritori" | "association";
  theme: string;
  order: string[];
  turn: number;
  turnStartedAt: number;
  ok: Record<string, number>;
  miss: Record<string, number>;
  updatedAt: number;
};
const voiceTurnKey = (groupId: string) => `sawakai:voice-turn:${groupId}`;

function publicVoiceTurn(state: VoiceTurnState) {
  return {
    ...state,
    seconds: voiceTurnSeconds,
    maxTurns: state.order.length * voiceTurnLaps,
    serverNow: Date.now(),
  };
}

app.get(`${root}/voice/turn`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const state = (await kv.get(voiceTurnKey(context.groupId))) as VoiceTurnState | null;
  return c.json({ game: state ? publicVoiceTurn(state) : null });
});

app.post(`${root}/voice/turn/start`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const key = voiceTurnKey(context.groupId);
  const current = (await kv.get(key)) as VoiceTurnState | null;
  if (current && current.status === "playing") {
    return c.json({ game: publicVoiceTurn(current) });
  }
  const body = await c.req.json().catch(() => ({}));
  const names = cleanVoiceNames(body.names);
  if (!names.includes(context.session.name)) names.unshift(context.session.name);
  const mode = body.mode === "association" ? "association" : "shiritori";
  const pick = <T,>(items: T[]) => items[Math.floor(Math.random() * items.length)];
  const state: VoiceTurnState = {
    id: crypto.randomUUID(),
    status: "playing",
    mode,
    theme: mode === "association" ? pick(voiceTurnThemes) : pick(voiceShiritoriStarts),
    order: shuffled(names).slice(0, voiceMaxMembers),
    turn: 0,
    turnStartedAt: Date.now(),
    ok: {},
    miss: {},
    updatedAt: Date.now(),
  };
  await kv.set(key, state);
  return c.json({ game: publicVoiceTurn(state) });
});

// ok=言えた / miss=言えなかった / timeout=時間切れ。turn は二重操作を防ぐための番号
app.post(`${root}/voice/turn/action`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  const key = voiceTurnKey(context.groupId);
  const state = (await kv.get(key)) as VoiceTurnState | null;
  if (!state || state.status !== "playing") return c.json({ game: null });
  const body = await c.req.json().catch(() => ({}));
  if (body.turn !== state.turn) return c.json({ game: publicVoiceTurn(state) });
  const action = body.action;
  if (action === "timeout") {
    if (Date.now() - state.turnStartedAt < (voiceTurnSeconds - 2) * 1000) {
      return c.json({ game: publicVoiceTurn(state) });
    }
  } else if (action !== "ok" && action !== "miss") {
    return c.json({ game: publicVoiceTurn(state) });
  }
  const speaker = state.order[state.turn % state.order.length];
  const ok = { ...state.ok };
  const miss = { ...state.miss };
  if (action === "ok") ok[speaker] = (ok[speaker] ?? 0) + 1;
  else miss[speaker] = (miss[speaker] ?? 0) + 1;
  const turn = state.turn + 1;
  const next: VoiceTurnState =
    turn >= state.order.length * voiceTurnLaps
      ? { ...state, ok, miss, turn, status: "finished", updatedAt: Date.now() }
      : { ...state, ok, miss, turn, turnStartedAt: Date.now(), updatedAt: Date.now() };
  await kv.set(key, next);
  return c.json({ game: publicVoiceTurn(next) });
});

app.post(`${root}/voice/turn/end`, async (c) => {
  const context = await voiceGameContext(c);
  if ("error" in context) return c.json({ error: context.error }, context.status);
  await kv.del(voiceTurnKey(context.groupId));
  return c.json({ game: null });
});

Deno.serve(app.fetch);
