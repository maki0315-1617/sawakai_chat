import {
  FormEvent,
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { projectId, publicAnonKey } from "../utils/supabase/info";
import VoiceCall from "./VoiceCall";
import DirectCall, { type DirectCallControl } from "./DirectCall";
import VoiceInput, { finishedReply, isSpokenSend, spokenSendContent } from "./VoiceInput";
import {
  failureMessage,
  isAndroidDevice,
  isDesktopDevice,
  iphoneReplyMicIsHeld,
  isIphoneDevice,
  isVoiceSupported,
  listenLikeChatInput,
  releaseAllMicrophones,
  startupChoice,
  listenOnce,
  primeDesktopMicrophone,
  normalizeInviteCode,
  normalizeName,
  type VoiceSession,
} from "./voiceJoin";
import DocumentsViewer from "./DocumentsViewer";
import PicturePuzzle from "./PicturePuzzle";
import MatchstickPractice from "./MatchstickPractice";
import NumberOrderPractice from "./NumberOrderPractice";
import WalkingApp from "./WalkingApp";
import LocationSharingPanel, { useLocationSharing } from "./LocationSharing";
import { SheetHandle, useSheetDrag } from "./sheetDrag";

type AvatarColor = "mint" | "peach" | "sand";

const MAX_MEDIA_VIDEO_SIZE = 50 * 1024 * 1024;
const MAX_MEDIA_VIDEO_DURATION_SECONDS = 60;

function tokyoChatDate(createdAt: string) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  const weekday = value("weekday");
  if (!year || !month || !day || !weekday) return null;
  return {
    key: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
    year,
    label: `${month}月${day}日（${weekday}）`,
  };
}

type ChatMessage = {
  id: string;
  sender: string;
  text: string;
  createdAt: string;
  avatar: AvatarColor;
  kind?: "message" | "system";
  groupName?: string;
  pending?: boolean;
  attachment?: {
    path: string;
    kind: "image" | "video";
    mimeType: string;
    size: number;
    fileName: string;
    signedUrl?: string;
  };
};

function MessageVideo({ src, fileName }: { src: string; fileName: string }) {
  const [aspectRatio, setAspectRatio] = useState("16 / 9");
  const [failed, setFailed] = useState<string | null>(null);

  return (
    <div className="message-video-frame" style={{ aspectRatio }}>
      <video
        className="message-media"
        controls
        playsInline
        preload="auto"
        src={src}
        onLoadedMetadata={(event) => {
          const { videoWidth, videoHeight } = event.currentTarget;
          if (videoWidth > 0 && videoHeight > 0) {
            setAspectRatio(`${videoWidth} / ${videoHeight}`);
          }
        }}
        onError={(event) => {
          const code = event.currentTarget.error?.code;
          setFailed(
            code === 2
              ? "通信が途切れました"
              : code === 3
                ? "動画を変換できませんでした"
                : "この形式は再生できません",
          );
        }}
        aria-label={fileName}
      />
      {failed && (
        <a
          className="message-video-fallback"
          href={src}
          rel="noreferrer"
          target="_blank"
        >
          {failed}。タップして別画面で開く
        </a>
      )}
    </div>
  );
}

type Profile = {
  name: string;
  imageUrl?: string;
};

type Member = {
  name: string;
  joinedAt: string;
  lastSeenAt: string;
  avatar: AvatarColor;
  participation?: "participating" | "not_participating" | null;
  callStatus?: "available" | "busy" | "offline";
  imageUrl?: string;
  isAdmin?: boolean;
};

type ThemeColor = "green" | "pink" | "blue" | "black";

type GroupSummary = {
  id: string;
  name: string;
  inviteCode: string;
  imageUrl?: string;
  unreadCount?: number;
  callAttention?: number;
  latestMessage?: {
    sender: string;
    text: string;
    createdAt: string;
    hasAttachment: boolean;
    kind?: "message" | "system";
  };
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
  correctIndex?: number
  explanation?: string
}

function mergeUniqueMessages(...pages: ChatMessage[][]): ChatMessage[] {
  const messages = new Map<string, ChatMessage>()
  pages.flat().forEach((message) => {
    const previous = messages.get(message.id)
    // 同じ添付はURLを保持し、動画の再読み込みを防ぐ
    const keepUrl =
      previous?.attachment?.signedUrl &&
      previous.attachment.path === message.attachment?.path
    messages.set(
      message.id,
      keepUrl && message.attachment
        ? {
            ...message,
            attachment: {
              ...message.attachment,
              signedUrl: previous!.attachment!.signedUrl,
            },
          }
        : message,
    )
  })
  return [...messages.values()]
}

type BrainDifficulty = "easy" | "normal" | "challenge"

type BrainRound = {
  id: string
  schemaVersion?: number
  mode: "group" | "practice"
  difficulty?: BrainDifficulty
  createdAt: string
  createdBy: string
  answered: boolean
  questions: BrainQuestion[]
}

type BrainResult = {
  score: number
  answers: number[]
  questions: Required<BrainQuestion>[]
}

type BrainSummary = {
  round: BrainRound | null
  result: BrainResult | null
  leaderboard: { rank: number; name: string; score: number }[]
  todayBest: { name: string; score: number }[]
  myTodayBest: number
  myTodayPlays: number
}

type GroupActivityKind =
  | "shiritori"
  | "association"
  | "memory"
  | "nine-puzzle"
  | "proverb-puzzle"
  | "memory-match"
  | "picture-puzzle"
type ProverbQuestion = {
  id: string
  pieces: string[]
  hint: string
}
type MemoryCard = { id: string; label: string }
type GroupActivity = {
  id: string
  kind: GroupActivityKind
  participants: string[]
  turnIndex: number
  status: "active" | "finished"
  createdAt: string
  createdBy: string
  prompt: string
  entries: { name: string; text: string; createdAt: string }[]
  board?: number[]
  photoIndex?: number
  scores?: Record<string, number>
  moves?: number
  questions?: ProverbQuestion[]
  questionIndex?: number
  wordBoard?: string[]
  solvedCount?: number
  nextQuestionAt?: string
  pendingQuestionIndex?: number
  cards?: MemoryCard[]
  revealedIds?: string[]
  matchedIds?: string[]
  lastMismatchIds?: string[]
  lastMismatchAt?: string
  nextTurnAt?: string
  pendingTurnIndex?: number
  matchesByName?: Record<string, number>
  attempts?: number
  closeReason?: "admin-away"
}

function createNinePuzzleBoard(): number[] {
  const target = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  let board = [...target]
  while (board.every((value, index) => value === target[index])) {
    board = [...target]
    for (let index = board.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(Math.random() * (index + 1))
      ;[board[index], board[swapIndex]] = [board[swapIndex], board[index]]
    }
  }
  return board
}

function isNinePuzzleComplete(board: number[]) {
  return board.length === 9 && board.every((value, index) => value === index + 1)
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
]

function shuffledList<T>(items: T[]) {
  const next = [...items]
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[next[index], next[swapIndex]] = [next[swapIndex], next[index]]
  }
  return next
}

function createProverbBoard(question: ProverbQuestion) {
  let board = shuffledList(question.pieces)
  while (
    board.length > 1 &&
    board.every((piece, index) => piece === question.pieces[index])
  ) {
    board = shuffledList(question.pieces)
  }
  return board
}

function isProverbComplete(board: string[], question?: ProverbQuestion) {
  return Boolean(
    question &&
      board.length === question.pieces.length &&
      board.every((piece, index) => piece === question.pieces[index]),
  )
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
]

function createMemoryCards(): MemoryCard[] {
  return shuffledList(
    memoryCardLabels.flatMap((label, pairIndex) => [
      { id: `${pairIndex}-a-${crypto.randomUUID()}`, label },
      { id: `${pairIndex}-b-${crypto.randomUUID()}`, label },
    ]),
  )
}

const shiritoriSuggestions: Record<string, string[]> = {
  あ: ["あさがお", "あめ", "あり"],
  い: ["いぬ", "いちご", "いす"],
  う: ["うさぎ", "うみ", "うちわ"],
  え: ["えんぴつ", "えび", "えがお"],
  お: ["おにぎり", "おちゃ", "おうち"],
  か: ["かめ", "かさ", "かぼちゃ"],
  き: ["きつね", "きのこ", "きつつき"],
  く: ["くるま", "くじら", "くつ"],
  け: ["けむし", "けいと", "けしごむ"],
  こ: ["こあら", "こま", "こいぬ"],
  さ: ["さくら", "さかな", "さつまいも"],
  し: ["しか", "しお", "しずく"],
  す: ["すいか", "すずめ", "すし"],
  せ: ["せみ", "せかい", "せなか"],
  そ: ["そら", "そり", "そば"],
  た: ["たいこ", "たぬき", "たまご"],
  ち: ["ちず", "ちょう", "ちくわ"],
  つ: ["つみき", "つくえ", "つばめ"],
  て: ["てがみ", "てぶくろ", "てまり"],
  と: ["とけい", "とまと", "とり"],
  な: ["なす", "なわ", "なみ"],
  に: ["にわとり", "にじ", "にく"],
  ぬ: ["ぬの", "ぬりえ", "ぬま"],
  ね: ["ねこ", "ねぎ", "ねずみ"],
  の: ["のり", "のはら", "のこぎり"],
  は: ["はさみ", "はな", "はち"],
  ひ: ["ひこうき", "ひつじ", "ひまわり"],
  ふ: ["ふね", "ふく", "ふろしき"],
  へ: ["へび", "へちま", "へいわ"],
  ほ: ["ほし", "ほたる", "ほうき"],
  ま: ["まり", "まくら", "まめ"],
  み: ["みず", "みかづき", "みみず"],
  む: ["むぎ", "むし", "むら"],
  め: ["めがね", "めだか", "めじろ"],
  も: ["もも", "もぐら", "もみじ"],
  や: ["やぎ", "やま", "やさい"],
  ゆ: ["ゆき", "ゆび", "ゆり"],
  よ: ["よる", "よっと", "ようふく"],
  ら: ["らっぱ", "らくだ", "らじお"],
  り: ["りす", "りんご", "りょうり"],
  る: ["るり", "ルビー", "ルーペ"],
  れ: ["れんげ", "れきし", "れたす"],
  ろ: ["ろうそく", "ろば", "ろてんぶろ"],
  わ: ["わに", "わた", "わかめ"],
  が: ["がっこう", "がらす", "がくせい"],
  ぎ: ["ぎんこう", "ぎゅうにゅう", "ぎたー"],
  ぐ: ["ぐんて", "ぐみ", "ぐらす"],
  げ: ["げた", "げんき", "げいじゅつ"],
  ご: ["ごま", "ごりら", "ごぼう"],
  ざ: ["ざる", "ざっし", "ざくろ"],
  じ: ["じてんしゃ", "じしょ", "じゃがいも"],
  ず: ["ずこう", "ずけい", "ずぼし"],
  ぜ: ["ぜりー", "ぜんざい", "ぜっけい"],
  ぞ: ["ぞう", "ぞうり", "ぞうすい"],
  だ: ["だるま", "だちょう", "だがし"],
  で: ["でんしゃ", "でぐち", "でんわ"],
  ど: ["どあ", "どんぐり", "どうぶつ"],
  ば: ["ばなな", "ばす", "ばら"],
  び: ["びわ", "びーだま", "びじゅつ"],
  ぶ: ["ぶどう", "ぶた", "ぶらんこ"],
  べ: ["べる", "べんとう", "べーぐる"],
  ぼ: ["ぼうし", "ぼーる", "ぼたもち"],
  ぱ: ["ぱんだ", "ぱせり", "ぱじゃま"],
  ぴ: ["ぴあの", "ぴんく", "ぴくにっく"],
  ぷ: ["ぷーる", "ぷらむ", "ぷちとまと"],
  ぺ: ["ぺっと", "ぺんき", "ぺがさす"],
  ぽ: ["ぽすと", "ぽけっと", "ぽんず"],
}

const associationSuggestions: Record<string, string[]> = {
  バナナ: ["黄色", "果物", "サル"],
  黄色: ["レモン", "ひまわり", "信号"],
  果物: ["りんご", "みかん", "ぶどう"],
  サル: ["動物", "山", "バナナ"],
  レモン: ["すっぱい", "紅茶", "黄色"],
  ひまわり: ["夏", "花", "黄色"],
  信号: ["道路", "車", "赤"],
  りんご: ["赤", "果物", "青森"],
  みかん: ["オレンジ色", "冬", "果物"],
  ぶどう: ["紫", "秋", "果物"],
  動物: ["ねこ", "いぬ", "動物園"],
  山: ["緑", "登山", "自然"],
  すっぱい: ["梅干し", "レモン", "酢"],
  紅茶: ["おやつ", "レモン", "カップ"],
  夏: ["海", "花火", "すいか"],
  花: ["春", "香り", "花束"],
  道路: ["車", "信号", "散歩"],
  車: ["道路", "旅行", "タイヤ"],
  赤: ["りんご", "消防車", "夕焼け"],
  青森: ["りんご", "ねぶた", "東北"],
  冬: ["雪", "こたつ", "みかん"],
  紫: ["ぶどう", "なす", "あじさい"],
  秋: ["紅葉", "栗", "ぶどう"],
  ねこ: ["動物", "ひげ", "こたつ"],
  いぬ: ["動物", "散歩", "公園"],
  動物園: ["ぞう", "きりん", "遠足"],
  海: ["夏", "魚", "砂浜"],
  花火: ["夏", "夜空", "お祭り"],
  すいか: ["夏", "赤", "海"],
  春: ["桜", "花", "入学"],
  雪: ["冬", "白", "雪だるま"],
  こたつ: ["冬", "みかん", "ねこ"],
  散歩: ["公園", "いぬ", "健康"],
  公園: ["散歩", "遊具", "緑"],
  旅行: ["電車", "温泉", "写真"],
  魚: ["海", "水族館", "料理"],
  桜: ["春", "花見", "ピンク"],
  お祭り: ["花火", "屋台", "夏"],
}

const memorySuggestions: Record<string, string[]> = {
  子どものころ好きだった遊び: ["かくれんぼ", "おにごっこ", "なわとび"],
  昔よく食べた懐かしい料理: ["カレーライス", "コロッケ", "おにぎり"],
  春になると思い出すこと: ["お花見", "入学式", "遠足"],
  行ってみたい日本の場所: ["京都", "北海道", "沖縄"],
  好きだった歌や音楽: ["童謡", "歌謡曲", "ラジオの音楽"],
  学校で楽しかった思い出: ["運動会", "給食", "修学旅行"],
  家族と出かけた思い出: ["海水浴", "動物園", "温泉"],
  昔使っていた懐かしい道具: ["黒電話", "そろばん", "ラジカセ"],
}

function normalizeAssociationWord(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, "").toLocaleLowerCase("ja")
}

function normalizeShiritoriWord(value: string): string {
  return value
    .trim()
    .replace(/[、。・\s！？!?]/g, "")
    .replace(/[ァ-ヶ]/g, (character) =>
      String.fromCharCode(character.charCodeAt(0) - 0x60),
    )
    .replace(/[ゃゅょぁぃぅぇぉっ]/g, (character) => {
      const replacements: Record<string, string> = {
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
      return replacements[character] ?? character
    })
}

function lastShiritoriCharacter(value: string): string {
  const normalized = normalizeShiritoriWord(value)
  return normalized.endsWith("ー") && normalized.length > 1
    ? (normalized.at(-2) ?? "")
    : (normalized.at(-1) ?? "")
}

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const apiRoot = `https://${projectId}.supabase.co/functions/v1/make-server-8e9e0c0c`;
const sessionStorageKey = "sawakai-session";
const profileStorageKey = "sawakai-profile";
const activeGroupStorageKey = "sawakai-active-group";
const notificationStorageKey = "sawakai-notifications";
const notificationPreviewStorageKey = "sawakai-notification-preview";
const notificationSystemStorageKey = "sawakai-notification-system";
const quietHoursStorageKey = "sawakai-quiet-hours";
const appBadgeStorageKey = "sawakai-app-badge";
const textSizeStorageKey = "sawakai-text-size";
const analyticsStorageKey = "sawakai-analytics";
const themeStorageKey = "sawakai-theme";
const visualSupportStorageKey = "sawakai-visual-support";
const visualCallButtons =
  "グループ通話は、画面の一番上の緑のボタンを一度押します。その下の青いボタンで、1対1の電話をします。";
const visualIncomingGuide =
  "電話が来たら、出るときは下の緑を押します。出ないときは、一番上の、出ない、を押してください。";
const visualCallGuide = `${visualCallButtons}${visualIncomingGuide}`;
const visualStartupAnnouncement =
  "茶話会アプリを起動しました。処理を起動して下さい。iPhone以外は音声で起動出来ます。グループ、電話、チャットと話して下さい。";
const visualRetryChoice =
  "もう一度お願いします。グループ、電話、チャット、と言ってください。どうぞ。";
const visualCloseHint =
  "この画面を閉じるときは、ブラウザまたはアプリを閉じてください。";
const visualIphoneRetapCue = "もう一度、画面を押してください。";
const visualReturnHome = "初期画面に戻りました。処理を選択して下さい。";
const visualWrongButton =
  "ボタン選択が誤っていませんか、もう一度選択して下さい";
const visualNotButton = "ボタンが選択されていません";
const visualCorrectCue =
  "内容を消しました。修正して下さい。終わったら、終わり、と言ってください。どうぞ。";
const replyModeStorageKey = "sawakai-reply-mode";
type ReplyMode = "ai" | "voice" | "write";
const appName = "茶話会・みんなで脳活";
const fallbackSuggestions = ["土曜でいいね", "何時ごろにしますか？"];

let blockedSpeech = "";
let speechKeepAlive = 0;
let speechEpoch = 0;
const speechQueue: {
  text: string;
  onEnd?: () => void;
  onError?: () => void;
}[] = [];
let speechPlaying = false;

function japaneseVoice() {
  if (!("speechSynthesis" in window)) return undefined;
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((voice) => voice.lang === "ja-JP") ??
    voices.find((voice) => voice.lang.toLowerCase().startsWith("ja"))
  );
}

function keepSpeechAlive() {
  window.clearInterval(speechKeepAlive);
  if (!("speechSynthesis" in window)) return;
  const synth = window.speechSynthesis;
  speechKeepAlive = window.setInterval(() => {
    if (!synth.speaking && !synth.pending) {
      window.clearInterval(speechKeepAlive);
      return;
    }
    synth.resume();
  }, 4000);
}

function guideSpeechBusy() {
  if (speechPlaying || speechQueue.length > 0 || blockedSpeech !== "") return true;
  if (isIphoneDevice()) return false;
  const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
  return Boolean(synth && (synth.speaking || synth.pending));
}

function iphoneAudioSession() {
  return (
    navigator as unknown as { audioSession?: { type: string } }
  ).audioSession;
}

function allowIphoneChatMic() {
  if (!isIphoneDevice()) return;
  try {
    const session = iphoneAudioSession();
    if (session?.type === "playback") session.type = "auto";
  } catch {
    // 古いiPhoneには音声セッションの切り替えがない
  }
}

function useIphoneSpeaker() {
  if (!isIphoneDevice() || iphoneReplyMicIsHeld()) return;
  try {
    const session = iphoneAudioSession();
    if (session?.type === "auto") session.type = "playback";
  } catch {
    // 古いiPhoneには音声セッションの切り替えがない
  }
}

function endVisualGuidance() {
  const synth = "speechSynthesis" in window ? window.speechSynthesis : null;
  const active =
    speechPlaying ||
    speechQueue.length > 0 ||
    blockedSpeech !== "" ||
    Boolean(synth && (synth.speaking || synth.pending));
  speechEpoch += 1;
  blockedSpeech = "";
  speechQueue.length = 0;
  speechPlaying = false;
  window.clearInterval(speechKeepAlive);
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
  return active;
}

function playNextSpeech() {
  if (speechPlaying || speechQueue.length === 0) return;
  if (!("speechSynthesis" in window)) {
    const dropped = speechQueue.shift();
    dropped?.onEnd?.();
    return;
  }
  const job = speechQueue.shift();
  if (!job) return;
  const epoch = speechEpoch;
  speechPlaying = true;
  const synth = window.speechSynthesis;
  const utterance = new SpeechSynthesisUtterance(job.text);
  utterance.lang = "ja-JP";
  utterance.rate = 0.9;
  const voice = japaneseVoice();
  if (voice) utterance.voice = voice;
  let finished = false;
  let notified = false;
  const notifyEnd = () => {
    if (notified || epoch !== speechEpoch) return;
    notified = true;
    job.onEnd?.();
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    window.clearTimeout(safety);
    if (epoch !== speechEpoch) return;
    speechPlaying = false;
    playNextSpeech();
  };
  const estimated = Math.min(90000, Math.max(8000, job.text.length * 400));
  const safety = window.setTimeout(() => {
    if (finished || epoch !== speechEpoch) return;
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      window.setTimeout(() => {
        if (finished || epoch !== speechEpoch) return;
        if (synth.speaking || synth.pending) synth.cancel();
        notifyEnd();
        finish();
      }, 20000);
      return;
    }
    notifyEnd();
    finish();
  }, estimated);
  utterance.onend = () => {
    if (epoch !== speechEpoch) {
      finished = true;
      window.clearTimeout(safety);
      return;
    }
    notifyEnd();
    finish();
  };
  utterance.onerror = (event) => {
    if (epoch !== speechEpoch) {
      finished = true;
      window.clearTimeout(safety);
      return;
    }
    if (event.error === "not-allowed") blockedSpeech = job.text;
    else if (event.error !== "interrupted" && event.error !== "canceled") {
      job.onError?.();
    }
    if (event.error !== "interrupted" && event.error !== "canceled") notifyEnd();
    finish();
  };
  synth.resume();
  useIphoneSpeaker();
  if (isIphoneDevice()) {
    const primer = new SpeechSynthesisUtterance(" ");
    primer.lang = "ja-JP";
    primer.volume = 0;
    synth.speak(primer);
  }
  synth.speak(utterance);
  keepSpeechAlive();
  // 再起動直後は読み上げ開始が遅れる。始まる前に終わった扱いにすると、マイクが先に開いて音が切れる。
  window.setTimeout(() => {
    if (epoch !== speechEpoch || finished) return;
    if (synth.speaking || synth.pending) return;
    finish();
  }, isIphoneDevice() ? 8000 : 350);
}

function speakJapanese(text: string, onEnd?: () => void, onError?: () => void) {
  if (!("speechSynthesis" in window)) {
    onEnd?.();
    return false;
  }
  const combined = blockedSpeech ? `${blockedSpeech}${text}` : text;
  blockedSpeech = "";
  speechQueue.push({ text: combined, onEnd, onError });
  playNextSpeech();
  return true;
}

function speakOrRetry(text: string) {
  speakJapanese(text);
  window.setTimeout(() => {
    if (!("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) return;
    blockedSpeech = text;
  }, 700);
}

if ("speechSynthesis" in window) {
  window.speechSynthesis.getVoices();
  document.addEventListener(
    "pointerup",
    (event) => {
      if (!blockedSpeech) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("button, a, input, textarea, [role='button']")
      ) {
        return;
      }
      const pending = blockedSpeech;
      blockedSpeech = "";
      speakJapanese(pending);
    },
    true,
  );
}

function loadStoredProfile(): Profile | null {
  const stored = localStorage.getItem(profileStorageKey);
  if (!stored) return null;

  try {
    const parsed: unknown = JSON.parse(stored);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "name" in parsed &&
      typeof parsed.name === "string" &&
      parsed.name.trim()
    ) {
      return {
        name: parsed.name,
        imageUrl:
          "imageUrl" in parsed && typeof parsed.imageUrl === "string"
            ? parsed.imageUrl
            : undefined,
      };
    }
  } catch {
    // A partial or legacy value should not prevent the app from opening.
  }

  localStorage.removeItem(profileStorageKey);
  localStorage.removeItem(sessionStorageKey);
  return null;
}

const localBrainQuestionBank: Record<
  BrainDifficulty,
  Required<BrainQuestion>[]
> = {
  easy: [
    {
      id: "local-easy-order",
      category: "暮らし",
      prompt: "植物の変化を早い順に並べたものはどれですか？",
      choices: ["つぼみ→花→実", "花→つぼみ→実", "実→花→つぼみ"],
      correctIndex: 0,
      explanation: "多くの植物は、つぼみから花が咲き、その後に実ができます。",
    },
    {
      id: "local-easy-attention",
      category: "注意",
      prompt: "数字の「2」はいくつありますか？ 2・5・2・8・2・9・2",
      choices: ["3つ", "4つ", "5つ"],
      correctIndex: 1,
      explanation: "左から数えると「2」は4つあります。",
    },
    {
      id: "local-easy-opposite",
      category: "ことば",
      prompt: "「増える」と反対の意味に近い言葉はどれですか？",
      choices: ["減る", "集まる", "続く"],
      correctIndex: 0,
      explanation: "増えるの反対は減るです。",
    },
    {
      id: "local-easy-time",
      category: "暮らし",
      prompt: "午前9時20分から40分後は何時ですか？",
      choices: ["午前9時50分", "午前10時", "午前10時20分"],
      correctIndex: 1,
      explanation: "9時20分に40分を足すと10時です。",
    },
  ],
  normal: [
    {
      id: "local-normal-sequence",
      category: "注意",
      prompt: "4・7・10・13と続きます。次の数字はどれですか？",
      choices: ["15", "16", "17"],
      correctIndex: 1,
      explanation: "3ずつ増えているので、13の次は16です。",
    },
    {
      id: "local-normal-proverb",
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
      id: "local-normal-shopping",
      category: "暮らし",
      prompt: "120円の品を3個買い、500円を出しました。おつりはいくらですか？",
      choices: ["120円", "140円", "160円"],
      correctIndex: 1,
      explanation: "120円×3個は360円なので、おつりは140円です。",
    },
    {
      id: "local-normal-word",
      category: "ことば",
      prompt: "仲間が違うものはどれですか？",
      choices: ["新聞", "雑誌", "冷蔵庫"],
      correctIndex: 2,
      explanation: "新聞と雑誌は読むものですが、冷蔵庫は家電です。",
    },
    {
      id: "local-normal-history-edo",
      category: "歴史",
      prompt: "江戸幕府を開いた人物は誰ですか？",
      choices: ["徳川家康", "豊臣秀吉", "織田信長"],
      correctIndex: 0,
      explanation: "徳川家康が江戸幕府を開きました。",
    },
    {
      id: "local-normal-history-era",
      category: "歴史",
      prompt: "江戸時代の次に始まった時代はどれですか？",
      choices: ["明治時代", "室町時代", "平安時代"],
      correctIndex: 0,
      explanation: "江戸時代の次は明治時代です。",
    },
    {
      id: "local-normal-history-kamakura",
      category: "歴史",
      prompt: "鎌倉幕府を開いた人物は誰ですか？",
      choices: ["源頼朝", "足利尊氏", "徳川家康"],
      correctIndex: 0,
      explanation: "源頼朝が鎌倉幕府を開きました。",
    },
    {
      id: "local-normal-history-kinkaku",
      category: "歴史",
      prompt: "金閣を建てたことで知られる人物は誰ですか？",
      choices: ["足利義満", "足利尊氏", "聖徳太子"],
      correctIndex: 0,
      explanation: "室町幕府3代将軍の足利義満が金閣を建てました。",
    },
    {
      id: "local-normal-history-meiji",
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
      id: "local-normal-difference",
      category: "間違い探し",
      prompt: "見本「春・夏・秋・冬」と一文字違うのはどれですか？",
      choices: ["春・夏・秋・冬", "春・夏・秌・冬", "春・夏・秋・冬"],
      correctIndex: 1,
      explanation: "2番だけ「秋」が「秌」になっています。",
    },
  ],
  challenge: [
    {
      id: "local-challenge-sequence",
      category: "注意",
      prompt: "1・2・4・7・11と続きます。次の数字はどれですか？",
      choices: ["15", "16", "17"],
      correctIndex: 1,
      explanation: "1、2、3、4と増える数が一つずつ大きくなるため、次は5を足して16です。",
    },
    {
      id: "local-challenge-memory",
      category: "注意",
      prompt: "青・赤・黄・青・緑・赤。2回出てきた色の組み合わせはどれですか？",
      choices: ["青と赤", "赤と黄", "青と緑"],
      correctIndex: 0,
      explanation: "青と赤がそれぞれ2回ずつ出てきます。",
    },
    {
      id: "local-challenge-time",
      category: "暮らし",
      prompt: "午前9時45分から午前11時20分までは何時間何分ですか？",
      choices: ["1時間25分", "1時間35分", "1時間45分"],
      correctIndex: 1,
      explanation: "9時45分から10時45分で1時間、さらに35分です。",
    },
    {
      id: "local-challenge-shopping",
      category: "計算",
      prompt: "680円と240円の品を買い、1000円を出しました。おつりはいくらですか？",
      choices: ["60円", "80円", "120円"],
      correctIndex: 1,
      explanation: "合計は920円なので、おつりは80円です。",
    },
    {
      id: "local-challenge-history-order",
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
      id: "local-challenge-history-restoration",
      category: "歴史",
      prompt: "大政奉還を行った江戸幕府最後の将軍は誰ですか？",
      choices: ["徳川慶喜", "徳川家光", "徳川吉宗"],
      correctIndex: 0,
      explanation: "第15代将軍の徳川慶喜が大政奉還を行いました。",
    },
    {
      id: "local-challenge-difference",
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
      id: "local-challenge-history-period",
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
      id: "local-challenge-history-onin",
      category: "歴史",
      prompt: "応仁の乱が起きた時代はどれですか？",
      choices: ["室町時代", "鎌倉時代", "江戸時代"],
      correctIndex: 0,
      explanation: "応仁の乱は室町時代に起きました。",
    },
    {
      id: "local-challenge-history-reform",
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
};

const safetyBrainQuestionBank: Required<BrainQuestion>[] = [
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
  { id: "common-freeze", category: "一般常識", prompt: "冷凍食品を買った後の扱いで適切なのはどれですか？", choices: ["なるべく早く冷凍庫へ入れる", "長時間常温に置く", "暖かい場所に置く"], correctIndex: 0, explanation: "品質と安全を保つため、持ち帰ったら早めに冷凍庫へ入れます。" },
  { id: "common-password", category: "一般常識", prompt: "インターネットのパスワード管理で安全なのはどれですか？", choices: ["他人に教えず使い回しを避ける", "全て同じにする", "紙に書いて玄関へ貼る"], correctIndex: 0, explanation: "推測されにくいパスワードを使い、サービスごとの使い回しを避けます。" },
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
  questions: Required<BrainQuestion>[],
  difficulty: BrainDifficulty,
  roundIndex: number,
  usedPrompts: Set<string> = new Set(),
): Required<BrainQuestion>[] {
  const categories = ["防犯", "健康", "医療", "一般常識", "漢字", "季節", "歴史"] as const
  const category = categories[roundIndex % categories.length]
  const pool =
    category === "歴史"
      ? localBrainQuestionBank[difficulty === "easy" ? "normal" : difficulty]
          .filter((question) => question.id.startsWith("added-history-"))
      : safetyBrainQuestionBank.filter((question) =>
          addedSafetyQuestionIds[category].has(question.id),
        )
  if (pool.length === 0) return questions

  const start = Math.floor(roundIndex / categories.length) % pool.length
  const selected =
    Array.from({ length: pool.length }, (_, offset) => pool[(start + offset) % pool.length])
      .find(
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
      ? { ...selected, id: `${selected.id}-${crypto.randomUUID()}` }
      : question,
  )
}

const localShapeQuestionBank: Record<
  BrainDifficulty,
  Required<BrainQuestion>[]
> = {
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
      explanation: "左列が丸と三角なので、右列も三角と丸にすると重なりません。",
    },
  ],
};

const localDifferencePairs = {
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
} as const;

function createLocalDifferenceQuestion(
  difficulty: "normal" | "challenge",
  playIndex: number,
): Required<BrainQuestion> {
  const pairs = localDifferencePairs[difficulty];
  const [original, changed] = pairs[playIndex % pairs.length];
  return {
    id: `local-difference-${difficulty}-${playIndex}`,
    category: "間違い探し",
    prompt: `見本「${original}」と一文字違うのはどれですか？`,
    choices: [original, changed, original],
    correctIndex: 1,
    explanation: `2番だけが見本の「${original}」と一文字違います。`,
  };
}

function createLocalEasyAttentionQuestion(
  playIndex: number,
): Required<BrainQuestion> {
  const digits = ["1", "2", "3", "4", "5"];
  const target = digits[playIndex % digits.length];
  const length = 7 + (playIndex % 4);
  const sequence = Array.from(
    { length },
    (_, index) => digits[(index * 2 + playIndex) % digits.length],
  );
  const count = sequence.filter((digit) => digit === target).length;
  return {
    id: `local-attention-easy-${playIndex}`,
    category: "注意",
    prompt: `次の並びに「${target}」はいくつありますか？ ${sequence.join("・")}`,
    choices: [
      `${Math.max(0, count - 1)}個`,
      `${count}個`,
      `${count + 1}個`,
    ],
    correctIndex: 1,
    explanation: `「${target}」は${count}個あります。`,
  };
}

function createLocalShapeQuestion(
  difficulty: BrainDifficulty,
  playIndex: number,
): Required<BrainQuestion> {
  const symbols = ["○", "△", "□", "☆", "◇"];
  const target = symbols[playIndex % symbols.length];
  const length =
    difficulty === "challenge"
      ? 13 + (playIndex % 4)
      : difficulty === "normal"
        ? 9 + (playIndex % 3)
        : 6 + (playIndex % 3);
  const sequence = Array.from(
    { length },
    (_, index) =>
      symbols[
        (index * (difficulty === "challenge" ? 3 : difficulty === "normal" ? 2 : 1) +
          playIndex) %
          symbols.length
      ],
  );
  const count = sequence.filter((symbol) => symbol === target).length;
  return {
    id: `local-shape-${difficulty}-${playIndex}`,
    category: "図形",
    prompt: `次の並びに「${target}」はいくつありますか？ ${sequence.join("・")}`,
    choices: [
      `${Math.max(0, count - 1)}個`,
      `${count}個`,
      `${count + 1}個`,
    ],
    correctIndex: 1,
    explanation: `左から確認すると「${target}」は${count}個あります。`,
  };
}

function createLocalBrainQuestions(
  difficulty: BrainDifficulty,
  groupId: string,
): Required<BrainQuestion>[] {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
  }).format(new Date());
  const historyKey = `sawakai-brain-history:${groupId}:${difficulty}:${today}`
  let history: string[] = []
  try {
    const stored = JSON.parse(localStorage.getItem(historyKey) ?? "[]")
    if (Array.isArray(stored)) history = stored.filter((item) => typeof item === "string")
  } catch {
    localStorage.removeItem(historyKey)
  }
  const playIndex = Math.floor(history.length / 5);
  const ranges = {
    easy: { first: 12, firstRange: 24, second: 4, secondRange: 15 },
    normal: { first: 25, firstRange: 45, second: 12, secondRange: 30 },
    challenge: { first: 6, firstRange: 7, second: 4, secondRange: 6 },
  }
  const range = ranges[difficulty]
  const firstStride = difficulty === "challenge" ? 3 : 7;
  const secondStride = difficulty === "challenge" ? 5 : 11;
  const first =
    range.first + ((playIndex * firstStride + 3) % range.firstRange);
  const second =
    range.second + ((playIndex * secondStride + 2) % range.secondRange);
  const total =
    difficulty === "challenge"
      ? first * second + first
      : difficulty === "normal"
        ? first + second - 10
        : first + second;
  const difference =
    difficulty === "challenge" ? first : difficulty === "normal" ? 5 : 3;
  const numericChoices = [
    total,
    total + difference,
    Math.max(1, total - difference),
  ].sort(
    () => Math.random() - 0.5,
  );
  const calculation: Required<BrainQuestion> = {
    id: `local-calculation-${Date.now()}`,
    category: "計算",
    prompt:
      difficulty === "challenge"
        ? `${first} × ${second} + ${first} はいくつですか？`
        : difficulty === "normal"
          ? `${first} + ${second} - 10 はいくつですか？`
          : `${first} + ${second} はいくつですか？`,
    choices: numericChoices.map(String),
    correctIndex: numericChoices.indexOf(total),
    explanation:
      difficulty === "challenge"
        ? `${first}×${second}を計算し、さらに${first}を足すと${total}です。`
        : difficulty === "normal"
          ? `${first}と${second}を足して10を引くと${total}です。`
          : `${first}に${second}を足すと${total}です。`,
  };
  const selectedShape = createLocalShapeQuestion(difficulty, playIndex);
  const shape = {
    ...selectedShape,
    id: `${selectedShape.id}-${crypto.randomUUID()}`,
  }
  const freshCommonIds = new Set([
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
  ])
  const mixedPool = safetyBrainQuestionBank.filter(
    (question) =>
      freshCommonIds.has(question.id) ||
      addedSafetyQuestionIds.防犯.has(question.id) ||
      addedSafetyQuestionIds.健康.has(question.id) ||
      addedSafetyQuestionIds.医療.has(question.id) ||
      addedSafetyQuestionIds.漢字.has(question.id) ||
      addedSafetyQuestionIds.季節.has(question.id),
  )
  const usedPrompts = new Set(history)
  const takeRandom = (pool: Required<BrainQuestion>[], count: number, seen: Set<string>) => {
    const picked: Required<BrainQuestion>[] = []
    for (const question of shuffledList(pool)) {
      if (seen.has(question.prompt)) continue
      seen.add(question.prompt)
      picked.push({
        ...question,
        id: `${question.id}-${crypto.randomUUID()}`,
      })
      if (picked.length === count) break
    }
    return picked
  }
  const seen = new Set<string>()
  const unused = mixedPool.filter((question) => !usedPrompts.has(question.prompt))
  const randomQuestions = [
    ...takeRandom(unused.length ? unused : mixedPool, 3, seen),
    ...takeRandom(mixedPool, 3, seen),
  ].slice(0, 3)
  const questionsWithAdded =
    difficulty === "easy"
      ? [calculation, shape, ...randomQuestions]
      : [randomQuestions[0], calculation, shape, ...randomQuestions.slice(1)]
  localStorage.setItem(
    historyKey,
    JSON.stringify(
      [...history, ...questionsWithAdded.map((question) => question.prompt)].slice(
        -300,
      ),
    ),
  )
  return questionsWithAdded
}

function hasValidBrainQuestions(round: BrainRound | null): boolean {
  return Boolean(
    round &&
      round.schemaVersion === 3 &&
      round.questions.length === 5 &&
      round.questions.every(
        (question) =>
          Array.isArray(question.choices) &&
          question.choices.length === 3 &&
          question.choices.every(
            (choice) => typeof choice === "string" && choice.trim().length > 0,
          ),
      ),
  );
}

function apiHeaders(token?: string, groupId?: string) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${publicAnonKey}`,
    ...(token ? { "X-Session-Token": token } : {}),
    ...(groupId ? { "X-Group-Id": groupId } : {}),
  };
}

function mediaHeaders(token: string, groupId: string) {
  return {
    Authorization: `Bearer ${publicAnonKey}`,
    "X-Session-Token": token,
    "X-Group-Id": groupId,
  };
}

function urlBase64ToUint8Array(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const binary = window.atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function compressImage(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const maxEdge = 1280;
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("画像を縮小できませんでした。");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.72),
  );
  if (!blob) throw new Error("画像を縮小できませんでした。");
  return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.webp`, {
    type: "image/webp",
  });
}

async function showSystemNotification(
  title: string,
  body: string,
  tag: string,
  renotify = false,
) {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }
  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration) {
      await registration.showNotification(title, {
        body,
        tag,
        renotify,
        icon: `${import.meta.env.BASE_URL}pwa-icon-192.png`,
        badge: `${import.meta.env.BASE_URL}pwa-icon-192.png`,
      } as NotificationOptions);
      return;
    }
  }
  new Notification(title, { body, tag });
}

function SendIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="22"
      viewBox="0 0 24 24"
      width="22"
    >
      <path
        d="m22 2-7 20-4-9-9-4L22 2Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d="m22 2-11 11"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="24"
      viewBox="0 0 24 24"
      width="24"
    >
      <path
        d="m6 6 12 12M18 6 6 18"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg aria-hidden="true" height="22" viewBox="0 0 24 24" width="22">
      <path
        d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"
        fill="currentColor"
      />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="24"
      viewBox="0 0 24 24"
      width="24"
    >
      <path
        d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function BrainIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="25"
      viewBox="0 0 24 24"
      width="25"
    >
      <path
        d="M9.5 4.2A3.2 3.2 0 0 0 4 6.4c0 .5.1 1 .3 1.4A3.5 3.5 0 0 0 5.5 14v.3A3.7 3.7 0 0 0 9.2 18H10V5.3c0-.4-.2-.8-.5-1.1ZM14.5 4.2A3.2 3.2 0 0 1 20 6.4c0 .5-.1 1-.3 1.4a3.5 3.5 0 0 1-1.2 6.2v.3a3.7 3.7 0 0 1-3.7 3.7H14V5.3c0-.4.2-.8.5-1.1Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
      <path
        d="M7 9.5h3M14 9.5h3M7.5 14H10M14 14h2.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
    </svg>
  )
}

function NinePuzzleGrid({
  board,
  disabled = false,
  onSelect,
  selectedIndex,
}: {
  board: number[]
  disabled?: boolean
  onSelect: (index: number) => void
  selectedIndex: number | null
}) {
  return (
    <div aria-label="1から9の並べ替えパズル" className="nine-puzzle-grid">
      {board.map((value, index) => {
        const correct = value === index + 1
        const selected = selectedIndex === index
        return (
          <button
            aria-label={`${value}のパネル${correct ? "、正しい位置" : ""}`}
            aria-pressed={selected}
            className={`${correct ? "is-correct" : ""} ${
              selected ? "is-selected" : ""
            }`}
            disabled={disabled}
            key={`${value}-${index}`}
            onClick={() => onSelect(index)}
            type="button"
          >
            {value}
            {correct && <small>正しい位置</small>}
          </button>
        )
      })}
    </div>
  )
}

function NinePuzzlePractice({ onBack }: { onBack: () => void }) {
  const [board, setBoard] = useState(createNinePuzzleBoard)
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [moves, setMoves] = useState(0)
  const complete = isNinePuzzleComplete(board)

  const selectTile = (index: number) => {
    if (complete) return
    if (selectedIndex === null) {
      setSelectedIndex(index)
      return
    }
    if (selectedIndex === index) {
      setSelectedIndex(null)
      return
    }
    setBoard((current) => {
      const next = [...current]
      ;[next[selectedIndex], next[index]] = [next[index], next[selectedIndex]]
      return next
    })
    setMoves((current) => current + 1)
    setSelectedIndex(null)
  }

  const restart = () => {
    setBoard(createNinePuzzleBoard())
    setSelectedIndex(null)
    setMoves(0)
  }

  return (
    <div className="nine-puzzle-screen">
      <button className="group-play-back" onClick={onBack}>
        遊びを選ぶ画面へ戻る
      </button>
      <p className="group-play-eyebrow">ひとりでゆっくり練習</p>
      <h3>みんなで9マス</h3>
      <div className={`nine-puzzle-status ${complete ? "is-complete" : ""}`}>
        <strong>
          {complete
            ? "完成しました"
            : selectedIndex === null
              ? "動かしたい数字を選びましょう"
              : "入れ替える相手を選びましょう"}
        </strong>
        <span>{moves}回 入れ替えました</span>
      </div>
      <NinePuzzleGrid
        board={board}
        disabled={complete}
        onSelect={selectTile}
        selectedIndex={selectedIndex}
      />
      {selectedIndex !== null && !complete && (
        <button
          className="nine-puzzle-cancel"
          onClick={() => setSelectedIndex(null)}
        >
          選び直す
        </button>
      )}
      <button className="nine-puzzle-restart" onClick={restart}>
        {complete ? "もう一度練習する" : "最初からやり直す"}
      </button>
    </div>
  )
}

function ProverbPuzzleBoard({
  board,
  disabled = false,
  onSelect,
  selectedIndex,
}: {
  board: string[]
  disabled?: boolean
  onSelect: (index: number) => void
  selectedIndex: number | null
}) {
  return (
    <div aria-label="ことわざの語句並べ替え" className="proverb-puzzle-board">
      {board.map((piece, index) => (
        <button
          aria-label={`${index + 1}番目、${piece}`}
          aria-pressed={selectedIndex === index}
          className={selectedIndex === index ? "is-selected" : ""}
          disabled={disabled}
          key={`${piece}-${index}`}
          onClick={() => onSelect(index)}
          type="button"
        >
          <small>{index + 1}</small>
          <strong>{piece}</strong>
        </button>
      ))}
    </div>
  )
}

function ProverbPuzzlePractice({ onBack }: { onBack: () => void }) {
  const [questions, setQuestions] = useState(() =>
    shuffledList(proverbQuestionBank).slice(0, 10),
  )
  const [questionIndex, setQuestionIndex] = useState(0)
  const [board, setBoard] = useState(() => createProverbBoard(questions[0]))
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  const [moves, setMoves] = useState(0)
  const [showMeaning, setShowMeaning] = useState(false)
  const complete = questionIndex >= questions.length
  const question = questions[Math.min(questionIndex, questions.length - 1)]

  const nextPracticeQuestion = () => {
    const nextQuestionIndex = questionIndex + 1
    setQuestionIndex(nextQuestionIndex)
    setShowMeaning(false)
    if (nextQuestionIndex < questions.length) {
      setBoard(createProverbBoard(questions[nextQuestionIndex]))
    }
  }

  const selectPiece = (index: number) => {
    if (complete || showMeaning) return
    if (selectedIndex === null) {
      setSelectedIndex(index)
      return
    }
    if (selectedIndex === index) {
      setSelectedIndex(null)
      return
    }
    const next = [...board]
    ;[next[selectedIndex], next[index]] = [next[index], next[selectedIndex]]
    setMoves((current) => current + 1)
    setSelectedIndex(null)
    if (isProverbComplete(next, question)) {
      setBoard(next)
      setShowMeaning(true)
    } else {
      setBoard(next)
    }
  }

  const restart = () => {
    const nextQuestions = shuffledList(proverbQuestionBank).slice(0, 10)
    setQuestions(nextQuestions)
    setQuestionIndex(0)
    setBoard(createProverbBoard(nextQuestions[0]))
    setSelectedIndex(null)
    setMoves(0)
    setShowMeaning(false)
  }

  return (
    <div className="proverb-puzzle-screen">
      <button className="group-play-back" onClick={onBack}>
        遊びを選ぶ画面へ戻る
      </button>
      <p className="group-play-eyebrow">ひとりでゆっくり練習</p>
      <h3>ことわざ並べ替え</h3>
      <div className={`proverb-puzzle-progress ${complete || showMeaning ? "is-complete" : ""}`}>
        <strong>
          {complete
            ? "10問完成しました"
            : showMeaning
              ? `正解　${question.pieces.join("")}`
              : `第${questionIndex + 1}問 / 10問`}
        </strong>
        <span>
          {complete
            ? `${moves}回の入れ替えで完成`
            : showMeaning
              ? question.hint
              : "語句を正しい順番に並べましょう"}
        </span>
      </div>
      <ProverbPuzzleBoard
        board={board}
        disabled={complete || showMeaning}
        onSelect={selectPiece}
        selectedIndex={selectedIndex}
      />
      {!complete && !showMeaning && (
        <p className="proverb-puzzle-guide">
          {selectedIndex === null
            ? "動かしたい語句を選びましょう"
            : "入れ替える語句を選びましょう"}
        </p>
      )}
      {selectedIndex !== null && !complete && !showMeaning && (
        <button
          className="nine-puzzle-cancel"
          onClick={() => setSelectedIndex(null)}
        >
          選び直す
        </button>
      )}
      {showMeaning && (
        <button className="group-play-start" onClick={nextPracticeQuestion}>
          {questionIndex + 1 >= questions.length
            ? "結果を見る"
            : "次の問題"}
        </button>
      )}
      <button className="nine-puzzle-restart" onClick={restart}>
        {complete ? "別の10問に挑戦する" : "最初からやり直す"}
      </button>
    </div>
  )
}

function MemoryMatchBoard({
  cards,
  disabled,
  matchedIds,
  onFlip,
  visibleIds,
}: {
  cards: MemoryCard[]
  disabled: boolean
  matchedIds: string[]
  onFlip: (cardId: string) => void
  visibleIds: string[]
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [page, setPage] = useState(0)
  const showPage = (nextPage: number) => {
    setPage(nextPage)
    scrollRef.current?.children[nextPage]?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
      inline: "start",
    })
  }
  const visible = new Set([...visibleIds, ...matchedIds])
  return (
    <div className="memory-match-board">
      <div className="memory-match-pages" role="tablist" aria-label="カード面">
        {[0, 1].map((pageIndex) => (
          <button
            aria-selected={page === pageIndex}
            className={page === pageIndex ? "is-active" : ""}
            key={pageIndex}
            onClick={() => showPage(pageIndex)}
            role="tab"
            type="button"
          >
            {pageIndex + 1}面
          </button>
        ))}
      </div>
      <div
        className="memory-match-scroll"
        onScroll={(event) => {
          const width = event.currentTarget.clientWidth
          if (width) setPage(Math.round(event.currentTarget.scrollLeft / width))
        }}
        ref={scrollRef}
      >
        {[cards.slice(0, 9), cards.slice(9, 18)].map((pageCards, pageIndex) => (
          <div
            aria-label={`${pageIndex + 1}面のカード`}
            className="memory-match-grid"
            key={pageIndex}
            role="tabpanel"
          >
            {pageCards.map((card, cardIndex) => {
              const isVisible = visible.has(card.id)
              const isMatched = matchedIds.includes(card.id)
              const cardNumber = pageIndex * 9 + cardIndex + 1
              return (
                <button
                  aria-label={
                    isVisible
                      ? `${cardNumber}番、${card.label}のカード`
                      : `${cardNumber}番、裏向きのカード`
                  }
                  className={`${isVisible ? "is-visible" : ""} ${
                    isMatched ? "is-matched" : ""
                  }`}
                  disabled={disabled || isMatched}
                  key={card.id}
                  onClick={() => onFlip(card.id)}
                  type="button"
                >
                  <span className="memory-card-number">{cardNumber}</span>
                  <span className="memory-card-face">
                    {isVisible ? card.label : "？"}
                  </span>
                  {isMatched && <small>そろいました</small>}
                </button>
              )
            })}
          </div>
        ))}
      </div>
      <p className="memory-match-swipe">左右に動かして、もう一方の面も見られます</p>
    </div>
  )
}

function MemoryMatchPractice({ onBack }: { onBack: () => void }) {
  const [cards, setCards] = useState(createMemoryCards)
  const [revealedIds, setRevealedIds] = useState<string[]>([])
  const [matchedIds, setMatchedIds] = useState<string[]>([])
  const [attempts, setAttempts] = useState(0)
  const [isChecking, setIsChecking] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const complete = matchedIds.length === cards.length

  useEffect(() => {
    if (!countdown) return
    const timeout = window.setTimeout(() => {
      if (countdown === 1) {
        setRevealedIds([])
        setIsChecking(false)
      }
      setCountdown((current) => Math.max(0, current - 1))
    }, 1000)
    return () => window.clearTimeout(timeout)
  }, [countdown])

  const flip = (cardId: string) => {
    if (isChecking || revealedIds.includes(cardId)) return
    if (!revealedIds.length) {
      setRevealedIds([cardId])
      return
    }
    const pair = [revealedIds[0], cardId]
    const first = cards.find((card) => card.id === pair[0])
    const second = cards.find((card) => card.id === pair[1])
    setAttempts((current) => current + 1)
    setRevealedIds(pair)
    if (first?.label === second?.label) {
      setMatchedIds((current) => [...current, ...pair])
      setRevealedIds([])
      return
    }
    setIsChecking(true)
    setCountdown(5)
  }

  const restart = () => {
    setCards(createMemoryCards())
    setRevealedIds([])
    setMatchedIds([])
    setAttempts(0)
    setIsChecking(false)
    setCountdown(0)
  }

  return (
    <div className="memory-match-screen">
      <button className="group-play-back" onClick={onBack}>
        遊びを選ぶ画面へ戻る
      </button>
      <p className="group-play-eyebrow">ひとりでゆっくり練習</p>
      <h3>みんなで神経衰弱</h3>
      <div className={`memory-match-status ${complete ? "is-complete" : ""}`}>
        <strong>
          {complete
            ? "9組そろいました"
            : countdown
              ? `カードを確認してください　${countdown}`
              : "同じカードを2枚見つけましょう"}
        </strong>
        <span>{matchedIds.length / 2}組完成・{attempts}回挑戦</span>
      </div>
      <MemoryMatchBoard
        cards={cards}
        disabled={complete || isChecking}
        matchedIds={matchedIds}
        onFlip={flip}
        visibleIds={revealedIds}
      />
      <button className="nine-puzzle-restart" onClick={restart}>
        {complete ? "もう一度遊ぶ" : "カードを配り直す"}
      </button>
    </div>
  )
}

function GroupActivities({
  activeGroupId,
  isAdmin,
  members,
  onBack,
  profile,
  token,
}: {
  activeGroupId: string
  isAdmin: boolean
  members: Member[]
  onBack: () => void
  profile: Profile
  token: string
}) {
  const [activity, setActivity] = useState<GroupActivity | null>(null)
  const [kind, setKind] = useState<GroupActivityKind>("shiritori")
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const [answer, setAnswer] = useState("")
  const [showHints, setShowHints] = useState(false)
  const [isPuzzlePractice, setIsPuzzlePractice] = useState(false)
  const [isProverbPractice, setIsProverbPractice] = useState(false)
  const [isMemoryMatchPractice, setIsMemoryMatchPractice] = useState(false)
  const [isPicturePuzzlePractice, setIsPicturePuzzlePractice] = useState(false)
  const [isMatchstickPractice, setIsMatchstickPractice] = useState(false)
  const [isNumberOrderPractice, setIsNumberOrderPractice] = useState(false)
  const [selectedPuzzleIndex, setSelectedPuzzleIndex] = useState<number | null>(
    null,
  )
  const [selectedProverbIndex, setSelectedProverbIndex] = useState<number | null>(
    null,
  )
  const [inviteNotice, setInviteNotice] = useState("")
  const [isInviting, setIsInviting] = useState(false)
  const [error, setError] = useState("")
  const [isBusy, setIsBusy] = useState(true)
  const [memoryCountdown, setMemoryCountdown] = useState(0)
  const [confirmAwayEnd, setConfirmAwayEnd] = useState(false)
  const advancingMemoryTurn = useRef(false)
  const selectionTouched = useRef(false)
  const spokenAwayEndRef = useRef("")

  const loadActivity = async (quiet = false) => {
    if (!quiet) setIsBusy(true)
    try {
      const loadLatest = async (path: string) => {
        const response = await fetch(`${apiRoot}${path}`, {
          headers: apiHeaders(token, activeGroupId),
          cache: "no-store",
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(result.error)
        return result.activity as GroupActivity | null
      }
      const results = await Promise.allSettled([
        loadLatest("/activities/latest"),
        loadLatest("/nine-puzzles/latest"),
        loadLatest("/proverb-puzzles/latest"),
        loadLatest("/memory-matches/latest"),
        loadLatest("/picture-puzzles/latest"),
      ])
      const candidates = results.flatMap((result) =>
        result.status === "fulfilled" && result.value ? [result.value] : [],
      )
      if (!candidates.length && results.every((result) => result.status === "rejected")) {
        throw results[0].status === "rejected"
          ? results[0].reason
          : new Error("みんなの遊びを読み込めませんでした。")
      }
      const activeCandidates = candidates.filter(
        (candidate) => candidate.status === "active",
      )
      const latest = [...(activeCandidates.length ? activeCandidates : candidates)]
        .sort(
          (first, second) =>
            new Date(first.createdAt).getTime() -
            new Date(second.createdAt).getTime(),
        )
        .at(-1) ?? null
      setActivity((current) =>
        current === null && latest?.status === "finished"
          ? null
          : latest,
      )
      setError("")
    } catch (reason) {
      if (!quiet) {
        setError(
          reason instanceof Error
            ? reason.message
            : "みんなの遊びを読み込めませんでした。",
        )
      }
    } finally {
      if (!quiet) setIsBusy(false)
    }
  }

  useEffect(() => {
    selectionTouched.current = false
    setSelectedNames(members.map((member) => member.name))
    void loadActivity()
    const interval = window.setInterval(() => void loadActivity(true), 4000)
    return () => window.clearInterval(interval)
  }, [activeGroupId])

  useEffect(() => {
    if (selectionTouched.current) return
    setSelectedNames(members.map((member) => member.name))
  }, [members])

  useEffect(() => {
    if (activity?.status !== "finished" || activity.closeReason !== "admin-away") return
    if (spokenAwayEndRef.current === activity.id) return
    spokenAwayEndRef.current = activity.id
    if (localStorage.getItem(visualSupportStorageKey) === "enabled") {
      speakJapanese("管理者が不在のため、遊びを終了しました。")
    }
  }, [activity?.id, activity?.status, activity?.closeReason])

  useEffect(() => {
    const adminMembers = members.filter((member) => member.isAdmin)
    const away =
      adminMembers.length > 0 &&
      adminMembers.every(
        (member) => (member.callStatus ?? "offline") === "offline",
      )
    const canEnd = Boolean(
      !isAdmin &&
        activity &&
        activity.status === "active" &&
        activity.participants.includes(profile.name) &&
        away,
    )
    if (!canEnd) setConfirmAwayEnd(false)
  }, [activity, isAdmin, members, profile.name])

  useEffect(() => {
    if (
      activity?.kind !== "memory-match" ||
      !activity.nextTurnAt ||
      activity.status !== "active"
    ) {
      setMemoryCountdown(0)
      advancingMemoryTurn.current = false
      return
    }
    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil(
          (new Date(activity.nextTurnAt!).getTime() - Date.now()) / 1000,
        ),
      )
      setMemoryCountdown(remaining)
      if (remaining === 0 && !advancingMemoryTurn.current) {
        advancingMemoryTurn.current = true
        void fetch(`${apiRoot}/memory-matches/${activity.id}/advance`, {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: "{}",
        })
          .then(async (response) => {
            const result = await response.json().catch(() => ({}))
            if (response.ok && result.activity) setActivity(result.activity)
          })
          .finally(() => {
            advancingMemoryTurn.current = false
          })
      }
    }
    tick()
    const interval = window.setInterval(tick, 250)
    return () => window.clearInterval(interval)
  }, [activity?.id, activity?.nextTurnAt, activity?.status, activeGroupId, token])

  useEffect(() => {
    setShowHints(false)
    setSelectedPuzzleIndex(null)
    setSelectedProverbIndex(null)
  }, [activity?.id, activity?.turnIndex])

  const start = async () => {
    setIsBusy(true)
    setError("")
    try {
      const endpoint =
        kind === "nine-puzzle"
          ? "/nine-puzzles"
          : kind === "proverb-puzzle"
            ? "/proverb-puzzles"
            : kind === "memory-match"
              ? "/memory-matches"
              : kind === "picture-puzzle"
                ? "/picture-puzzles"
                : "/activities"
      const response = await fetch(`${apiRoot}${endpoint}`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ kind, participants: selectedNames }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
      setAnswer("")
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "遊びを開始できませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const notifySelected = async () => {
    const recipients = selectedNames.filter((name) => name !== profile.name)
    if (!recipients.length) return
    setIsInviting(true)
    setInviteNotice("")
    setError("")
    try {
      const inviteEndpoint =
        kind === "nine-puzzle"
          ? "/nine-puzzles/invite"
          : kind === "proverb-puzzle"
            ? "/proverb-puzzles/invite"
            : kind === "memory-match"
              ? "/memory-matches/invite"
              : kind === "picture-puzzle"
                ? "/picture-puzzles/invite"
                : "/activities/invite"
      const response = await fetch(`${apiRoot}${inviteEndpoint}`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ kind, participants: recipients }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setInviteNotice(
        result.notifiedCount > 0
          ? `${result.notifiedCount}人に遊びのお誘いを送りました。`
          : "選んだ参加者は、まだ通知を有効にしていません。",
      )
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "お誘いの通知を送れませんでした。",
      )
    } finally {
      setIsInviting(false)
    }
  }

  const activityAction = async (
    action: "answer" | "skip" | "finish",
    answerText = answer,
  ) => {
    if (!activity) return
    const submittedAnswer = answerText.trim()
    if (action === "answer" && !submittedAnswer) return
    setIsBusy(true)
    setError("")
    try {
      const activityRoot =
        activity.kind === "nine-puzzle"
          ? "nine-puzzles"
          : activity.kind === "proverb-puzzle"
            ? "proverb-puzzles"
            : activity.kind === "memory-match"
              ? "memory-matches"
              : activity.kind === "picture-puzzle"
                ? "picture-puzzles"
                : "activities"
      const response = await fetch(
        `${apiRoot}/${activityRoot}/${activity.id}/${action}`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body:
            action === "answer"
              ? JSON.stringify({ text: submittedAnswer })
              : "{}",
        },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
      setAnswer("")
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "操作を完了できませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const joinPicturePuzzle = async () => {
    if (!activity || activity.kind !== "picture-puzzle") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/picture-puzzles/${activity.id}/join`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: "{}",
        },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "参加できませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const submitPicturePuzzleTime = async (seconds: number, hints = 0) => {
    if (!activity || activity.kind !== "picture-puzzle") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/picture-puzzles/${activity.id}/complete`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ seconds, hints }),
        },
      )
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "タイムを記録できませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const movePuzzle = async (first: number, second: number) => {
    if (!activity || activity.kind !== "nine-puzzle") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/nine-puzzles/${activity.id}/move`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ first, second }),
        },
      )
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
      setSelectedPuzzleIndex(null)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "パネルを入れ替えられませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const selectPuzzleTile = (index: number) => {
    if (selectedPuzzleIndex === null) {
      setSelectedPuzzleIndex(index)
      return
    }
    if (selectedPuzzleIndex === index) {
      setSelectedPuzzleIndex(null)
      return
    }
    void movePuzzle(selectedPuzzleIndex, index)
  }

  const moveProverb = async (first: number, second: number) => {
    if (!activity || activity.kind !== "proverb-puzzle") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/proverb-puzzles/${activity.id}/move`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ first, second }),
        },
      )
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
      setSelectedProverbIndex(null)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "語句を入れ替えられませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const advanceProverbQuestion = async () => {
    if (!activity || activity.kind !== "proverb-puzzle") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/proverb-puzzles/${activity.id}/advance`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: "{}",
        },
      )
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error)
      setActivity(result.activity)
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "次の問題へ進めませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const selectProverbPiece = (index: number) => {
    if (selectedProverbIndex === null) {
      setSelectedProverbIndex(index)
      return
    }
    if (selectedProverbIndex === index) {
      setSelectedProverbIndex(null)
      return
    }
    void moveProverb(selectedProverbIndex, index)
  }

  const flipMemoryCard = async (cardId: string) => {
    if (!activity || activity.kind !== "memory-match") return
    setIsBusy(true)
    setError("")
    try {
      const response = await fetch(
        `${apiRoot}/memory-matches/${activity.id}/flip`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ cardId }),
        },
      )
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error)
      if (result.activity.nextTurnAt) setMemoryCountdown(5)
      setActivity(result.activity)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "カードをめくれませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const gameNames: Record<GroupActivityKind, string> = {
    shiritori: "しりとり",
    association: "連想リレー",
    memory: "思い出お題",
    "nine-puzzle": "みんなで9マス",
    "proverb-puzzle": "ことわざ並べ替え",
    "memory-match": "みんなで神経衰弱",
    "picture-puzzle": "絵合わせ",
  }
  const gameDescriptions: Record<GroupActivityKind, string> = {
    shiritori: "前の言葉の最後の文字から、次の言葉をつなぎます",
    association: "前の言葉から思い浮かぶものを順番に答えます",
    memory: "懐かしいお題について、一人ずつ思い出を話します",
    "nine-puzzle": "2枚を選んで入れ替え、1から9まで順番に並べます",
    "proverb-puzzle": "語句を入れ替えて、ランダムなことわざ10問を完成させます",
    "memory-match": "18枚のカードから同じ言葉の9組を見つけます",
    "picture-puzzle": "全員同じ写真パズルを完成させて、タイムを競います",
  }
  const currentName = activity
    ? activity.participants[activity.turnIndex % activity.participants.length]
    : ""
  const myTurn = currentName === profile.name
  const previousWord = activity?.entries.at(-1)?.text ?? ""
  const requiredShiritoriCharacter = previousWord
    ? lastShiritoriCharacter(previousWord)
    : ""
  const usedShiritoriWords = new Set(
    activity?.entries.map((entry) => normalizeShiritoriWord(entry.text)) ?? [],
  )
  const associationKey = normalizeAssociationWord(activity?.prompt ?? "")
  const usedAssociationWords = new Set(
    activity?.entries.map((entry) => normalizeAssociationWord(entry.text)) ?? [],
  )
  const suggestions =
    activity?.kind === "shiritori"
      ? requiredShiritoriCharacter
        ? (shiritoriSuggestions[requiredShiritoriCharacter] ?? []).filter(
            (word) => !usedShiritoriWords.has(normalizeShiritoriWord(word)),
          )
        : ["りんご", "さくら", "ねこ"]
      : activity?.kind === "association"
        ? (associationSuggestions[associationKey] ?? []).filter(
            (word) => !usedAssociationWords.has(normalizeAssociationWord(word)),
          )
        : (memorySuggestions[activity?.prompt ?? ""] ?? [])

  if (isMatchstickPractice) {
    return <MatchstickPractice onBack={() => setIsMatchstickPractice(false)} />
  }

  if (isNumberOrderPractice) {
    return (
      <NumberOrderPractice onBack={() => setIsNumberOrderPractice(false)} />
    )
  }

  if (isPuzzlePractice) {
    return <NinePuzzlePractice onBack={() => setIsPuzzlePractice(false)} />
  }

  if (isProverbPractice) {
    return <ProverbPuzzlePractice onBack={() => setIsProverbPractice(false)} />
  }

  if (isMemoryMatchPractice) {
    return <MemoryMatchPractice onBack={() => setIsMemoryMatchPractice(false)} />
  }

  if (isPicturePuzzlePractice) {
    return (
      <PicturePuzzle
        currentName={profile.name}
        error=""
        isAdmin={false}
        isSubmitting={false}
        onBack={() => setIsPicturePuzzlePractice(false)}
      />
    )
  }

  if (isBusy && !activity) {
    return <div className="group-play-loading">準備しています…</div>
  }

  const admins = members.filter((member) => member.isAdmin)
  const adminsAway =
    admins.length > 0 &&
    admins.every((member) => (member.callStatus ?? "offline") === "offline")
  const participantCanEnd = Boolean(
    !isAdmin &&
      activity &&
      activity.status === "active" &&
      activity.participants.includes(profile.name) &&
      adminsAway,
  )
  const askToEndForAbsentAdmin = () => {
    setConfirmAwayEnd(true)
    if (localStorage.getItem(visualSupportStorageKey) === "enabled") {
      speakJapanese("この遊びを終えますか。ここまでの記録は残ります。")
    }
  }
  const awayEndButton = participantCanEnd ? (
    <button
      className="group-play-away-end"
      onClick={askToEndForAbsentAdmin}
      type="button"
    >
      この遊びを終える
    </button>
  ) : null
  const awayEndDialog = confirmAwayEnd ? (
    <div className="dialog-backdrop">
      <section
        aria-labelledby="away-end-title"
        aria-modal="true"
        className="confirm-dialog"
        role="dialog"
      >
        <h2 id="away-end-title">この遊びを終えますか</h2>
        <p className="dialog-note">ここまでの記録は残ります。</p>
        <div className="dialog-actions">
          <button
            className="dialog-button dialog-button--back"
            onClick={() => setConfirmAwayEnd(false)}
            type="button"
          >
            戻る
          </button>
          <button
            className="dialog-button dialog-button--send"
            onClick={() => {
              setConfirmAwayEnd(false)
              void activityAction("finish")
            }}
            type="button"
          >
            終える
          </button>
        </div>
      </section>
    </div>
  ) : null
  const absenceHeadline = "管理者が不在のため、遊びを終了しました"

  if (
    activity?.kind === "nine-puzzle" &&
    activity.status === "finished"
  ) {
    const complete = isNinePuzzleComplete(activity.board ?? [])
    return (
      <div className="group-play-review nine-puzzle-review">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-review__hero">
          <span>
            {activity.closeReason === "admin-away"
              ? absenceHeadline
              : complete
                ? "みんなで完成"
                : "パズルを終了しました"}
          </span>
          <h3>みんなで9マス</h3>
          <strong>{activity.moves ?? 0}回 入れ替えました</strong>
        </div>
        <NinePuzzleGrid
          board={activity.board ?? [1, 2, 3, 4, 5, 6, 7, 8, 9]}
          disabled
          onSelect={() => undefined}
          selectedIndex={null}
        />
        {isAdmin ? (
          <button
            className="group-play-start"
            onClick={() => setActivity(null)}
          >
            次の遊びを選ぶ
          </button>
        ) : (
          <p className="group-play-waiting">
            管理者が次の遊びを始めるまでお待ちください。
          </p>
        )}
      </div>
    )
  }

  if (
    activity?.kind === "proverb-puzzle" &&
    activity.status === "finished"
  ) {
    const allComplete =
      (activity.solvedCount ?? 0) >= (activity.questions?.length ?? 10)
    return (
      <div className="group-play-review proverb-puzzle-review">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-review__hero">
          <span>
            {activity.closeReason === "admin-away"
              ? absenceHeadline
              : allComplete
                ? "10問完成"
                : "並べ替えを終了しました"}
          </span>
          <h3>ことわざ並べ替え</h3>
          <strong>
            {activity.solvedCount ?? 0}問正解・{activity.moves ?? 0}回入れ替え
          </strong>
        </div>
        <p className="proverb-puzzle-result">
          {allComplete
            ? "みんなで力を合わせて、すべてのことわざを完成させました。"
            : "続きはまた次回、みんなで挑戦しましょう。"}
        </p>
        {isAdmin ? (
          <button
            className="group-play-start"
            onClick={() => setActivity(null)}
          >
            次の遊びを選ぶ
          </button>
        ) : (
          <p className="group-play-waiting">
            管理者が次の遊びを始めるまでお待ちください。
          </p>
        )}
      </div>
    )
  }

  if (activity?.kind === "memory-match" && activity.status === "finished") {
    const scores = Object.entries(activity.matchesByName ?? {}).sort(
      ([, first], [, second]) => second - first,
    )
    const totalPairs = (activity.matchedIds?.length ?? 0) / 2
    return (
      <div className="group-play-review memory-match-review">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-review__hero">
          <span>
            {activity.closeReason === "admin-away"
              ? absenceHeadline
              : (activity.matchedIds?.length ?? 0) === 18
                ? "9組そろいました"
                : "ゲームを終了しました"}
          </span>
          <h3>みんなで神経衰弱</h3>
          <strong>{activity.attempts ?? 0}回挑戦しました</strong>
        </div>
        <div className="memory-match-total-result">
          <span>みんなで見つけたペア</span>
          <strong>
            {totalPairs}<small> / 9組</small>
          </strong>
        </div>
        <h4 className="memory-match-results-title">参加者ごとのペア数</h4>
        <div className="memory-match-results">
          {scores.map(([name, score]) => (
            <div key={name}>
              <span>{name}さん</span>
              <strong>{score}組</strong>
            </div>
          ))}
        </div>
        {isAdmin ? (
          <button className="group-play-start" onClick={() => setActivity(null)}>
            次の遊びを選ぶ
          </button>
        ) : (
          <p className="group-play-waiting">
            管理者が次の遊びを始めるまでお待ちください。
          </p>
        )}
      </div>
    )
  }

  if (activity?.status === "finished") {
    return (
      <div className="group-play-review">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-review__hero">
          <span>
            {activity.closeReason === "admin-away"
              ? absenceHeadline
              : "おつかれさまでした"}
          </span>
          <h3>{gameNames[activity.kind]}の振り返り</h3>
          <strong>{activity.entries.length}回つながりました</strong>
        </div>
        <div className="group-play-history">
          <h4>みんなの答え</h4>
          {activity.entries.length ? (
            activity.entries.map((entry, index) => (
              <div key={`${entry.createdAt}-${index}`}>
                <strong>{entry.name}</strong>
                <span>{entry.text}</span>
              </div>
            ))
          ) : (
            <p className="group-play-waiting">
              今回は回答がありませんでした。また遊んでみましょう。
            </p>
          )}
        </div>
        {isAdmin ? (
          <button
            className="group-play-start"
            onClick={() => setActivity(null)}
          >
            次の遊びを選ぶ
          </button>
        ) : (
          <p className="group-play-waiting">
            管理者が次の遊びを始めるまで、この記録を見返せます。
          </p>
        )}
      </div>
    )
  }

  if (activity?.kind === "picture-puzzle") {
    return (
      <>
      <PicturePuzzle
        activity={activity}
        currentName={profile.name}
        error={error}
        isAdmin={isAdmin}
        isSubmitting={isBusy}
        key={activity.id}
        onBack={onBack}
        onFinish={() => void activityAction("finish")}
        onAwayFinish={participantCanEnd ? askToEndForAbsentAdmin : undefined}
        onJoin={() => void joinPicturePuzzle()}
        onNext={() => setActivity(null)}
        onSubmit={(seconds, hints) =>
          void submitPicturePuzzleTime(seconds, hints)
        }
      />
      {awayEndDialog}
    </>
    )
  }

  if (!activity) {
    return (
      <div className="group-play-setup">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <p className="group-play-eyebrow">指先で選んで、みんなで楽しむ</p>
        <h3>みんなの遊び</h3>
        <p className="group-play-lead">
          遊びを選んで、みんなで楽しみましょう。
        </p>
        <div className="group-play-games">
          {(
            [
              "shiritori",
              "association",
              "memory",
              "nine-puzzle",
              "proverb-puzzle",
              "memory-match",
              "picture-puzzle",
            ] as const
          ).map((value) => (
              <button
                aria-pressed={kind === value}
                className={kind === value ? "is-selected" : ""}
                key={value}
                onClick={() => {
                  setKind(value)
                  setInviteNotice("")
                }}
              >
                <strong>{gameNames[value]}</strong>
                <span>{gameDescriptions[value]}</span>
              </button>
            ))}
          <button
            type="button"
            onClick={() => {
              if (localStorage.getItem(visualSupportStorageKey) === "enabled") {
                speakJapanese("画面を見て遊ぶ問題です。")
              }
              setIsMatchstickPractice(true)
            }}
          >
            <strong>マッチ棒パズル</strong>
            <span>ひとりで、棒を動かして式を完成させます</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (localStorage.getItem(visualSupportStorageKey) === "enabled") {
                speakJapanese(
                  "ばらばらの数字を、小さい順に押す遊びです。画面を見てください。",
                )
              }
              setIsNumberOrderPractice(true)
            }}
          >
            <strong>ばらばらの数字</strong>
            <span>ひとりで、小さい順に押します</span>
          </button>
        </div>
        {kind === "nine-puzzle" && (
          <button
            className="nine-puzzle-practice-launch"
            onClick={() => setIsPuzzlePractice(true)}
          >
            <strong>ひとりで練習する</strong>
            <span>通知や参加者選択なしですぐに始められます</span>
          </button>
        )}
        {kind === "proverb-puzzle" && (
          <button
            className="nine-puzzle-practice-launch"
            onClick={() => setIsProverbPractice(true)}
          >
            <strong>ひとりで練習する</strong>
            <span>ランダムに選ばれた10問へすぐに挑戦できます</span>
          </button>
        )}
        {kind === "memory-match" && (
          <button
            className="nine-puzzle-practice-launch"
            onClick={() => setIsMemoryMatchPractice(true)}
          >
            <strong>ひとりで練習する</strong>
            <span>18枚・9組のカードですぐに始められます</span>
          </button>
        )}
        {kind === "picture-puzzle" && (
          <button
            className="nine-puzzle-practice-launch"
            onClick={() => setIsPicturePuzzlePractice(true)}
          >
            <strong>ひとりで練習する</strong>
            <span>参加者選択なしで始めて、写真パズルに挑戦できます</span>
          </button>
        )}
        <h4>遊ぶ人を選ぶ</h4>
        <div className="group-play-members">
          {members.map((member) => {
            const selected = selectedNames.includes(member.name)
            return (
              <button
                aria-pressed={selected}
                className={selected ? "is-selected" : ""}
                key={member.name}
                onClick={() => {
                  selectionTouched.current = true
                  setInviteNotice("")
                  setSelectedNames((current) =>
                    selected
                      ? current.filter((name) => name !== member.name)
                      : [...current, member.name],
                  )
                }}
              >
                <span>{selected ? "✓" : "＋"}</span>
                {member.name}
              </button>
            )
          })}
        </div>
        {error && <p className="group-play-error">{error}</p>}
        {inviteNotice && (
          <p className="group-play-invite-notice">{inviteNotice}</p>
        )}
        {isAdmin ? (
          <>
            <button
              className="group-play-invite"
              disabled={
                !selectedNames.some((name) => name !== profile.name) ||
                isInviting
              }
              onClick={() => void notifySelected()}
            >
              {isInviting ? "通知を送っています…" : "選んだ人に通知する"}
            </button>
            <button
              className="group-play-start"
              disabled={selectedNames.length < 2 || isBusy}
              onClick={() => void start()}
            >
              {selectedNames.length < 2
                ? "2人以上選んでください"
                : `${selectedNames.length}人で始める`}
            </button>
          </>
        ) : (
          <p className="group-play-waiting">
            管理者が遊びを始めるまでお待ちください。
          </p>
        )}
      </div>
    )
  }

  if (activity.kind === "memory-match") {
    const waitingForNextTurn = Boolean(activity.nextTurnAt)
    const visibleIds = [
      ...(activity.revealedIds ?? []),
      ...(waitingForNextTurn ? (activity.lastMismatchIds ?? []) : []),
    ]
    const selectedCards = visibleIds.flatMap((cardId) => {
      const index = activity.cards?.findIndex((card) => card.id === cardId) ?? -1
      const card = index >= 0 ? activity.cards?.[index] : undefined
      return card
        ? [
            {
              ...card,
              number: index + 1,
              page: index < 9 ? 1 : 2,
            },
          ]
        : []
    })
    return (
      <div className="group-play-active memory-match-screen">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-heading">
          <span>みんなで神経衰弱</span>
          <strong>{(activity.matchedIds?.length ?? 0) / 2}組 / 9組</strong>
        </div>
        <div className={`group-play-turn ${myTurn ? "is-my-turn" : ""}`}>
          <small>{myTurn ? "あなたの番です" : "次の人"}</small>
          <strong>{currentName}さん</strong>
        </div>
        <div className="memory-match-status">
          <strong>
            {waitingForNextTurn
              ? "2枚のカードを確認してください"
              : myTurn
                ? visibleIds.length
                  ? "もう1枚選びましょう"
                  : "カードを1枚選びましょう"
                : `${currentName}さんの操作を待っています`}
          </strong>
          {waitingForNextTurn ? (
            <span className="memory-match-countdown">
              次の方まで <b>{Math.max(1, memoryCountdown)}</b>
            </span>
          ) : (
            <span>2面を左右に動かして、同じ言葉を探します</span>
          )}
        </div>
        {selectedCards.length > 0 && (
          <div className="memory-match-shared-selection" aria-live="polite">
            <span>{currentName}さんがめくったカード</span>
            <div>
              {selectedCards.map((card) => (
                <strong key={card.id}>
                  <small>{card.page}面</small>
                  {card.number}番
                  <b>{card.label}</b>
                </strong>
              ))}
            </div>
          </div>
        )}
        <MemoryMatchBoard
          cards={activity.cards ?? []}
          disabled={!myTurn || isBusy || waitingForNextTurn}
          matchedIds={activity.matchedIds ?? []}
          onFlip={(cardId) => void flipMemoryCard(cardId)}
          visibleIds={visibleIds}
        />
        <p className="memory-match-score">
          {activity.attempts ?? 0}回挑戦・あなたは
          {activity.matchesByName?.[profile.name] ?? 0}組発見
        </p>
        {error && <p className="group-play-error">{error}</p>}
        {isAdmin && (
          <div className="group-play-admin">
            <button onClick={() => void activityAction("skip")}>
              今の人をスキップ
            </button>
            <button onClick={() => void activityAction("finish")}>
              神経衰弱を終了
            </button>
          </div>
        )}
        {awayEndButton}
        {awayEndDialog}
      </div>
    )
  }

  if (activity.kind === "proverb-puzzle") {
    const questionIndex = activity.questionIndex ?? 0
    const question = activity.questions?.[questionIndex]
    const wordBoard = activity.wordBoard ?? question?.pieces ?? []
    const showingMeaning =
      Boolean(activity.nextQuestionAt) ||
      isProverbComplete(wordBoard, question)
    const canAdvanceQuestion =
      activity.participants.includes(profile.name) || isAdmin
    return (
      <div className="group-play-active proverb-puzzle-screen">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-heading">
          <span>ことわざ並べ替え</span>
          <strong>第{questionIndex + 1}問 / 10問</strong>
        </div>
        <div className={`group-play-turn ${myTurn ? "is-my-turn" : ""}`}>
          <small>{myTurn ? "あなたの番です" : "次の人"}</small>
          <strong>{currentName}さん</strong>
        </div>
        <div className={`proverb-puzzle-progress ${showingMeaning ? "is-complete" : ""}`}>
          <strong>
            {showingMeaning
              ? `正解　${question?.pieces.join("") ?? ""}`
              : myTurn
              ? selectedProverbIndex === null
                ? "動かしたい語句を選びましょう"
                : "入れ替える語句を選びましょう"
              : `${currentName}さんの操作を待っています`}
          </strong>
          <span>
            {showingMeaning
              ? question?.hint ?? ""
              : "語句を正しい順番に並べましょう"}
          </span>
        </div>
        <ProverbPuzzleBoard
          board={wordBoard}
          disabled={!myTurn || isBusy || showingMeaning}
          onSelect={selectProverbPiece}
          selectedIndex={selectedProverbIndex}
        />
        <p className="proverb-puzzle-score">
          ここまで {activity.solvedCount ?? 0}問正解・
          {activity.moves ?? 0}回入れ替え
        </p>
        {showingMeaning &&
          (canAdvanceQuestion ? (
            <button
              className="group-play-start"
              disabled={isBusy}
              onClick={() => void advanceProverbQuestion()}
            >
              {questionIndex + 1 >= (activity.questions?.length ?? 10)
                ? "結果を見る"
                : "次の問題"}
            </button>
          ) : (
            <p className="group-play-waiting">
              {currentName}さんが次の問題へ進むのをお待ちください。
            </p>
          ))}
        {selectedProverbIndex !== null && myTurn && !showingMeaning && (
          <button
            className="nine-puzzle-cancel"
            onClick={() => setSelectedProverbIndex(null)}
          >
            選び直す
          </button>
        )}
        {error && <p className="group-play-error">{error}</p>}
        {isAdmin && (
          <div className="group-play-admin">
            <button onClick={() => void activityAction("skip")}>
              今の人をスキップ
            </button>
            <button onClick={() => void activityAction("finish")}>
              並べ替えを終了
            </button>
          </div>
        )}
        {awayEndButton}
        {awayEndDialog}
      </div>
    )
  }

  if (activity.kind === "nine-puzzle") {
    const puzzleBoard = activity.board ?? [1, 2, 3, 4, 5, 6, 7, 8, 9]
    return (
      <div className="group-play-active nine-puzzle-screen">
        <button className="group-play-back" onClick={onBack}>
          脳活タイムへ戻る
        </button>
        <div className="group-play-heading">
          <span>みんなで9マス</span>
          <strong>{activity.moves ?? 0}回 入れ替え</strong>
        </div>
        <div className={`group-play-turn ${myTurn ? "is-my-turn" : ""}`}>
          <small>{myTurn ? "あなたの番です" : "次の人"}</small>
          <strong>{currentName}さん</strong>
        </div>
        <div className="nine-puzzle-status">
          <strong>
            {myTurn
              ? selectedPuzzleIndex === null
                ? "動かしたい数字を選びましょう"
                : "入れ替える相手を選びましょう"
              : `${currentName}さんの操作を待っています`}
          </strong>
          <span>1から9まで順番に並べると完成です</span>
        </div>
        <NinePuzzleGrid
          board={puzzleBoard}
          disabled={!myTurn || isBusy}
          onSelect={selectPuzzleTile}
          selectedIndex={selectedPuzzleIndex}
        />
        {selectedPuzzleIndex !== null && myTurn && (
          <button
            className="nine-puzzle-cancel"
            onClick={() => setSelectedPuzzleIndex(null)}
          >
            選び直す
          </button>
        )}
        {error && <p className="group-play-error">{error}</p>}
        {isAdmin && (
          <div className="group-play-admin">
            <button onClick={() => void activityAction("skip")}>
              今の人をスキップ
            </button>
            <button onClick={() => void activityAction("finish")}>
              パズルを終了
            </button>
          </div>
        )}
        {awayEndButton}
        {awayEndDialog}
      </div>
    )
  }

  return (
    <div className="group-play-active">
      <button className="group-play-back" onClick={onBack}>
        脳活タイムへ戻る
      </button>
      <div className="group-play-heading">
        <span>{gameNames[activity.kind]}</span>
        <strong>{activity.entries.length}回つながりました</strong>
      </div>
      <div className={`group-play-turn ${myTurn ? "is-my-turn" : ""}`}>
        <small>{myTurn ? "あなたの番です" : "次の人"}</small>
        <strong>{currentName}さん</strong>
      </div>
      <div className="group-play-instruction">
        {activity.kind === "shiritori" ? (
          <>
            <span>前の言葉</span>
            <strong>{previousWord || "好きな言葉から始めましょう"}</strong>
          </>
        ) : (
          <>
            <span>
              {activity.kind === "association" ? "前の言葉" : "今日のお題"}
            </span>
            <strong>{activity.prompt}</strong>
          </>
        )}
      </div>
      {myTurn ? (
        <div className="group-play-answer">
          <label htmlFor="group-play-answer">あなたの答え</label>
          <input
            autoComplete="off"
            enterKeyHint="send"
            id="group-play-answer"
            maxLength={40}
            onChange={(event) => {
              setAnswer(event.target.value)
              setError("")
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                answer.trim() &&
                !isBusy
              ) {
                event.preventDefault()
                void activityAction("answer", answer)
              }
            }}
            placeholder="ここに入力"
            value={answer}
          />
          <p className="group-play-answer-note">
            {activity.kind === "shiritori"
              ? "回答例にない言葉も、しりとりとしてつながれば使えます。"
              : activity.kind === "association"
                ? "前の言葉から思い浮かぶ、まだ出ていない言葉を答えましょう。"
                : "回答例にない思い出も自由に答えられます。"}
          </p>
          <button
            aria-expanded={showHints}
            className="group-play-hint-toggle"
            onClick={() => setShowHints((current) => !current)}
            type="button"
          >
            {showHints ? "ヒントを閉じる" : "ヒントを見る"}
          </button>
          {showHints && (
            <div className="group-play-hint-panel">
              <span>回答例</span>
              {suggestions.length > 0 ? (
                <div className="group-play-hints">
                  {suggestions.map((suggestion) => (
                    <button
                      aria-pressed={answer === suggestion}
                      className={answer === suggestion ? "is-selected" : ""}
                      key={suggestion}
                      onClick={() => {
                        setAnswer(suggestion)
                        setError("")
                      }}
                      type="button"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="group-play-hint-note">
                  {activity.kind === "shiritori"
                    ? `「${requiredShiritoriCharacter}」から始まる言葉を考えてみましょう。`
                    : activity.kind === "association"
                      ? `「${activity.prompt}」の色・形・仲間・使う場所を考えてみましょう。`
                      : `「${activity.prompt}」について、いつ・どこで・誰と過ごしたか思い出してみましょう。`}
                </p>
              )}
            </div>
          )}
          <button
            className="group-play-submit"
            disabled={!answer.trim() || isBusy}
            onClick={() => void activityAction("answer", answer)}
          >
            答えて次の人へ
          </button>
        </div>
      ) : (
        <p className="group-play-waiting">
          {currentName}さんの答えを待っています。
        </p>
      )}
      {error && <p className="group-play-error">{error}</p>}
      <div className="group-play-history">
        <h4>みんなの答え</h4>
        {[...activity.entries]
          .reverse()
          .slice(0, 8)
          .map((entry, index) => (
            <div key={`${entry.createdAt}-${index}`}>
              <strong>{entry.name}</strong>
              <span>{entry.text}</span>
            </div>
          ))}
      </div>
      {isAdmin && (
        <div className="group-play-admin">
          <button onClick={() => void activityAction("skip")}>
            今の人をスキップ
          </button>
          <button onClick={() => void activityAction("finish")}>
            遊びを終了
          </button>
        </div>
      )}
      {awayEndButton}
      {awayEndDialog}
    </div>
  )
}

function BrainPanel({
  activeGroupId,
  isAdmin,
  members,
  onClose,
  onTrack,
  profile,
  token,
}: {
  activeGroupId: string
  isAdmin: boolean
  members: Member[]
  onClose: () => void
  onTrack: (event: string) => void
  profile: Profile
  token: string
}) {
  const [mode, setMode] = useState<"group" | "practice">("group")
  const [difficulty, setDifficulty] = useState<BrainDifficulty>("normal")
  const [summary, setSummary] = useState<BrainSummary | null>(null)
  const [answers, setAnswers] = useState<number[]>([])
  const [questionIndex, setQuestionIndex] = useState(0)
  const [isBusy, setIsBusy] = useState(true)
  const [busyKind, setBusyKind] = useState<
    "loading" | "generating" | "submitting"
  >("loading")
  const [error, setError] = useState("")
  const [useLocalBrain, setUseLocalBrain] = useState(false)
  const [showActivities, setShowActivities] = useState(false)

  const emptySummary = (): BrainSummary => ({
    round: null,
    result: null,
    leaderboard: [],
    todayBest: [],
    myTodayBest: 0,
    myTodayPlays: 0,
  })

  const activateLocalBrainHome = () => {
    setUseLocalBrain(true)
    setSummary(emptySummary())
    setAnswers([])
    setQuestionIndex(0)
    setError("")
  }

  const beginLocalRound = (
    nextMode: "group" | "practice",
    serverFallback = true,
  ) => {
    const questions = createLocalBrainQuestions(difficulty, activeGroupId)
    if (serverFallback) setUseLocalBrain(true)
    setSummary((current) => ({
      round: {
        id: `local-${crypto.randomUUID()}`,
        schemaVersion: 3,
        mode: nextMode,
        difficulty,
        createdAt: new Date().toISOString(),
        createdBy: profile.name,
        answered: false,
        questions,
      },
      result: null,
      leaderboard: [],
      todayBest: current?.todayBest ?? [],
      myTodayBest: current?.myTodayBest ?? 0,
      myTodayPlays: current?.myTodayPlays ?? 0,
    }))
    setAnswers([])
    setQuestionIndex(0)
    onTrack("brain_started")
  }

  const load = async (nextMode = mode) => {
    setIsBusy(true)
    setBusyKind("loading")
    setError("")
    if (nextMode === "practice") {
      setSummary((current) => ({
        round: null,
        result: null,
        leaderboard: current?.leaderboard ?? [],
        todayBest: current?.todayBest ?? [],
        myTodayBest: current?.myTodayBest ?? 0,
        myTodayPlays: current?.myTodayPlays ?? 0,
      }))
      setAnswers([])
      setQuestionIndex(0)
      setIsBusy(false)
      return
    }
    try {
      const response = await fetch(`${apiRoot}/brain/rounds?mode=${nextMode}`, {
        headers: apiHeaders(token, activeGroupId),
        cache: "no-store",
      })
      if (response.status === 404) {
        activateLocalBrainHome()
        return
      }
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error ?? "脳活タイムを読み込めませんでした。")
      }
      const loadedRound = result.round as BrainRound | null
      const hasValidQuestions = hasValidBrainQuestions(loadedRound)
      setSummary(
        loadedRound && !hasValidQuestions
          ? { ...result, round: null, result: null, leaderboard: [] }
          : result,
      )
      setAnswers([])
      setQuestionIndex(0)
    } catch {
      activateLocalBrainHome()
    } finally {
      setIsBusy(false)
    }
  }

  useEffect(() => {
    void load("group")
  }, [])

  useEffect(() => {
    if (useLocalBrain) return
    if (mode === "group" && !isAdmin) return
    void fetch(`${apiRoot}/brain/rounds/prepare`, {
      method: "POST",
      headers: apiHeaders(token, activeGroupId),
      body: JSON.stringify({ mode, difficulty }),
    }).catch(() => undefined)
  }, [activeGroupId, difficulty, isAdmin, mode, token, useLocalBrain])

  const changeMode = (nextMode: "group" | "practice") => {
    setMode(nextMode)
    void load(nextMode)
  }

  const startRound = async (nextMode: "group" | "practice") => {
    setMode(nextMode)
    setIsBusy(true)
    setBusyKind("generating")
    setError("")
    if (nextMode === "practice" || useLocalBrain) {
      beginLocalRound(nextMode, useLocalBrain)
      setIsBusy(false)
      return
    }
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 7000)
    try {
      const response = await fetch(`${apiRoot}/brain/rounds`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ mode: nextMode, difficulty }),
        signal: controller.signal,
      })
      if (response.status === 404) {
        beginLocalRound(nextMode)
        return
      }
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error ?? "問題を用意できませんでした。")
      }
      if (!hasValidBrainQuestions(result.round ?? null)) {
        beginLocalRound(nextMode)
        return
      }
      setSummary({
        round: result.round,
        result: null,
        leaderboard: [],
        todayBest: summary?.todayBest ?? [],
        myTodayBest: summary?.myTodayBest ?? 0,
        myTodayPlays: summary?.myTodayPlays ?? 0,
      })
      setAnswers([])
      setQuestionIndex(0)
      onTrack("brain_started")
    } catch {
      beginLocalRound(nextMode)
    } finally {
      window.clearTimeout(timeout)
      setIsBusy(false)
    }
  }

  const selectAnswer = (choiceIndex: number) => {
    setAnswers((current) => {
      const next = [...current]
      next[questionIndex] = choiceIndex
      return next
    })
  }

  const submitAnswers = async () => {
    if (!summary?.round || answers.length !== 5) return
    setIsBusy(true)
    setBusyKind("submitting")
    setError("")
    if (useLocalBrain || summary.round.id.startsWith("local-")) {
      const questions = summary.round
        .questions as Required<BrainQuestion>[]
      const score = questions.reduce(
        (total, question, index) =>
          total + (question.correctIndex === answers[index] ? 1 : 0),
        0,
      )
      const localResult: BrainResult = { score, answers, questions }
      setSummary((current) =>
        current?.round
          ? {
              ...current,
              round: { ...current.round, answered: true },
              result: localResult,
              leaderboard:
                mode === "group"
                  ? [{ rank: 1, name: profile.name, score }]
                  : [],
              todayBest:
                mode === "group"
                  ? [{ name: profile.name, score }]
                  : current.todayBest,
              myTodayBest:
                mode === "group"
                  ? Math.max(current.myTodayBest, score)
                  : current.myTodayBest,
              myTodayPlays:
                mode === "group"
                  ? current.myTodayPlays + 1
                  : current.myTodayPlays,
            }
          : current,
      )
      onTrack("brain_completed")
      setIsBusy(false)
      return
    }
    try {
      const response = await fetch(
        `${apiRoot}/brain/rounds/${summary.round.id}/submit`,
        {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ answers }),
        },
      )
      if (response.status === 404) {
        setUseLocalBrain(true)
        throw new Error("この回を読み込めませんでした。新しい5問を始めてください。")
      }
      const result = await response.json()
      if (!response.ok) {
        throw new Error(result.error ?? "答えを送信できませんでした。")
      }
      setSummary((current) =>
        current
          ? {
              ...current,
              result: result.result,
              leaderboard: result.leaderboard,
              round: current.round
                ? { ...current.round, answered: true }
                : null,
              myTodayBest:
                mode === "group"
                  ? Math.max(current.myTodayBest, result.result.score)
                  : current.myTodayBest,
              myTodayPlays:
                mode === "group"
                  ? current.myTodayPlays + 1
                  : current.myTodayPlays,
            }
          : current,
      )
      onTrack("brain_completed")
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "答えを送信できませんでした。",
      )
    } finally {
      setIsBusy(false)
    }
  }

  const round = summary?.round
  const question = round?.questions[questionIndex]
  const result = summary?.result
  const showQuestion = round && !round.answered && !result
  const topScore = summary?.todayBest[0]?.score ?? 0

  if (showActivities) {
    return (
      <div className="brain-backdrop">
        <section
          aria-labelledby="group-play-title"
          aria-modal="true"
          className="brain-panel"
          role="dialog"
        >
          <header className="brain-panel__header">
            <div className="brain-title-mark">
              <BrainIcon />
            </div>
            <div>
              <p>順番に答えて楽しむ</p>
              <h2 id="group-play-title">みんなの遊び</h2>
            </div>
            <button
              aria-label="みんなの遊びを閉じる"
              className="dialog-close"
              onClick={onClose}
            >
              <CloseIcon />
            </button>
          </header>
          <div className="brain-panel__body">
            <GroupActivities
              activeGroupId={activeGroupId}
              isAdmin={isAdmin}
              members={members}
              onBack={() => setShowActivities(false)}
              profile={profile}
              token={token}
            />
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="brain-backdrop">
      <section
        aria-labelledby="brain-title"
        aria-modal="true"
        className="brain-panel"
        role="dialog"
      >
        <header className="brain-panel__header">
          <div className="brain-title-mark">
            <BrainIcon />
          </div>
          <div>
            <p>1回5問・3回で楽しめます</p>
            <h2 id="brain-title">脳活タイム</h2>
          </div>
          <button
            aria-label="脳活タイムを閉じる"
            className="dialog-close"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>

        <div className="brain-panel__body">
          <button
            className="group-play-launch"
            onClick={() => setShowActivities(true)}
          >
            <strong>みんなの遊び</strong>
            <span>しりとり・9マス・ことわざ・神経衰弱など</span>
          </button>

          <section className="brain-quiz-mode-card">
            <div>
              <strong>5問クイズ</strong>
              <span>参加方法を選んで問題に挑戦します</span>
            </div>
            <nav aria-label="5問クイズの参加方法" className="brain-mode-tabs">
              <button
                className={mode === "group" ? "is-active" : ""}
                onClick={() => changeMode("group")}
              >
                <strong>みんなで</strong>
                <small>同じ問題に参加</small>
              </button>
              <button
                className={mode === "practice" ? "is-active" : ""}
                onClick={() => changeMode("practice")}
              >
                <strong>ひとり練習</strong>
                <small>自分のペースで回答</small>
              </button>
            </nav>
          </section>

          {isBusy && (
            <div className="brain-loading" role="status">
              <span />
              <div>
                <strong>
                  {busyKind === "generating"
                    ? "問題を開いています"
                    : busyKind === "submitting"
                      ? "答えを採点しています"
                      : "脳活タイムを読み込んでいます"}
                </strong>
                <small>
                  {busyKind === "generating"
                    ? `${
                        {
                          easy: "やさしい",
                          normal: "ふつう",
                          challenge: "チャレンジ",
                        }[difficulty]
                      }の問題を開いています`
                    : "そのままお待ちください"}
                </small>
              </div>
            </div>
          )}

          {!isBusy && error && (
            <div className="brain-error" role="alert">
              <p>{error}</p>
              <button onClick={() => void load()}>もう一度試す</button>
            </div>
          )}

          {!isBusy && !error && !showQuestion && (
            <div className="brain-difficulty">
              <strong>難しさを選ぶ</strong>
              <div role="group" aria-label="問題の難しさ">
                {(
                  [
                    ["easy", "やさしい", "ゆっくり考える"],
                    ["normal", "ふつう", "少し考えごたえ"],
                    ["challenge", "チャレンジ", "歴史も含む難問"],
                  ] as const
                ).map(([value, label, note]) => (
                  <button
                    aria-pressed={difficulty === value}
                    className={difficulty === value ? "is-selected" : ""}
                    key={value}
                    onClick={() => setDifficulty(value)}
                  >
                    <span>{label}</span>
                    <small>{note}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!isBusy && !error && showQuestion && question && (
            <div className="brain-question">
              <div className="brain-progress">
                <span>
                  第{questionIndex + 1}問 <b>{question.category}</b>
                  <i>
                    第{((summary?.myTodayPlays ?? 0) % 3) + 1}回 / 3回・
                    {
                      {
                        easy: "やさしい",
                        normal: "ふつう",
                        challenge: "チャレンジ",
                      }[round.difficulty ?? difficulty]
                    }
                  </i>
                </span>
                <strong>{questionIndex + 1} / 5</strong>
              </div>
              <div className="brain-progress-bar">
                <span
                  className={`brain-progress-bar__fill brain-progress-bar__fill--${questionIndex + 1}`}
                />
              </div>
              <h3>{question.prompt}</h3>
              <div
                className="brain-choices"
                key={`${round.id}-${question.id}-${questionIndex}`}
              >
                {question.choices.slice(0, 3).map((choice, choiceIndex) => (
                  <button
                    className={
                      answers[questionIndex] === choiceIndex
                        ? "is-selected"
                        : ""
                    }
                    key={`${question.id}-${choiceIndex}`}
                    onClick={() => selectAnswer(choiceIndex)}
                  >
                    <span>{["A", "B", "C"][choiceIndex]}</span>
                    {choice}
                  </button>
                ))}
              </div>
              <button
                className="brain-next-button"
                disabled={answers[questionIndex] === undefined}
                onClick={() => {
                  if (questionIndex < 4) {
                    setQuestionIndex((current) => current + 1)
                  } else {
                    void submitAnswers()
                  }
                }}
              >
                {questionIndex < 4 ? "次の問題へ" : "結果を見る"}
              </button>
              {questionIndex > 0 && (
                <button
                  className="brain-back-button"
                  onClick={() => setQuestionIndex((current) => current - 1)}
                >
                  前の問題に戻る
                </button>
              )}
            </div>
          )}

          {!isBusy && !error && result && (
            <div className="brain-result">
              <p className="brain-result__eyebrow">
                {mode === "practice" ? "練習の結果" : "今回の結果"}
              </p>
              <div className="brain-score">
                <strong>{result.score}</strong>
                <span>問正解 / 5問</span>
              </div>
              <p className="brain-cheer">
                {result.score === 5
                  ? "全問正解です。すばらしい集中力でした。"
                  : result.score >= 3
                    ? "あと一歩です。楽しく取り組めました。"
                    : "参加することが大切です。おつかれさまでした。"}
              </p>

              <div className="brain-review">
                <h3>答え合わせ</h3>
                {result.questions.map((item, index) => {
                  const correct = result.answers[index] === item.correctIndex
                  return (
                    <article key={item.id}>
                      <span className={correct ? "is-correct" : "is-missed"}>
                        {correct ? "正解" : "おしい"}
                      </span>
                      <div>
                        <strong>
                          {index + 1}. {item.choices[item.correctIndex]}
                        </strong>
                        <p>{item.explanation}</p>
                      </div>
                    </article>
                  )
                })}
              </div>

              {mode === "group" && summary && (
                <>
                  <div className="brain-stats">
                    <div>
                      <span>今日の自己ベスト</span>
                      <strong>{summary.myTodayBest} / 5</strong>
                    </div>
                    <div>
                      <span>今日の参加</span>
                      <strong>{summary.myTodayPlays}回</strong>
                    </div>
                  </div>
                  {summary.myTodayPlays > 0 &&
                    summary.myTodayPlays % 3 === 0 && (
                      <p className="brain-break-note">
                        3回楽しみました。お茶を飲んで、ひと休みしませんか。
                      </p>
                    )}
                </>
              )}

              <div className="brain-replay-actions">
                {mode === "practice" ? (
                  <button onClick={() => void startRound("practice")}>
                    もう一度練習する
                  </button>
                ) : isAdmin ? (
                  <button onClick={() => void startRound("group")}>
                    新しい5問を始める
                  </button>
                ) : (
                  <p>次の回は管理者が始められます。</p>
                )}
                <button
                  onClick={() =>
                    changeMode(mode === "practice" ? "group" : "practice")
                  }
                >
                  {mode === "practice" ? "みんなの問題を見る" : "ひとりで練習"}
                </button>
              </div>
            </div>
          )}

          {!isBusy && !error && !showQuestion && !result && (
            <div className="brain-home">
              <p className="brain-home__lead">
                正解を競うだけでなく、みんなで気軽に楽しむ時間です。
              </p>
              <div className="brain-daily-card">
                <span>今日のグループ最高点</span>
                <strong>
                  {topScore ? `${topScore} / 5` : "まだありません"}
                </strong>
              </div>
              {mode === "group" && round?.answered && (
                <p className="brain-waiting">この回は回答済みです。</p>
              )}
              <div className="brain-start-actions">
                {mode === "group" && isAdmin && (
                  <button
                    className="brain-start-card brain-start-card--group"
                    onClick={() => void startRound("group")}
                  >
                    <span className="brain-start-card__icon">
                      <PeopleIcon />
                    </span>
                    <span>
                      <strong>みんなの5問を始める</strong>
                      <small>このグループで順位を楽しみます</small>
                    </span>
                  </button>
                )}
                {mode === "group" && !isAdmin && !round && (
                  <p className="brain-waiting">
                    みんなの5問は管理者が始めると参加できます。
                  </p>
                )}
                <button
                  className="brain-start-card"
                  onClick={() => void startRound("practice")}
                >
                  <span className="brain-start-card__icon">
                    <BrainIcon />
                  </span>
                  <span>
                    <strong>ひとりで練習する</strong>
                    <small>練習の点数は順位に入りません</small>
                  </span>
                </button>
              </div>
              <p className="brain-safety-note">
                無理のない範囲でお楽しみください。結果は健康状態を判定するものではありません。
              </p>
            </div>
          )}

          {!isBusy &&
            !error &&
            mode === "group" &&
            summary &&
            (summary.leaderboard.length > 0 ||
              summary.todayBest.length > 0) && (
              <aside className="brain-ranking">
                {summary.leaderboard.length > 0 && (
                  <>
                    <h3>今回の順位</h3>
                    <ol>
                      {summary.leaderboard.map((entry) => (
                        <li key={entry.name}>
                          <span>{entry.rank}</span>
                          <strong>
                            {entry.name}
                            {entry.name === profile.name ? "（あなた）" : ""}
                          </strong>
                          <b>{entry.score} / 5</b>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
                {summary.todayBest.length > 0 && (
                  <>
                    <h3>今日のベスト</h3>
                    <ol>
                      {summary.todayBest.slice(0, 5).map((entry, index) => (
                        <li key={entry.name}>
                          <span>{index + 1}</span>
                          <strong>{entry.name}</strong>
                          <b>{entry.score} / 5</b>
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </aside>
            )}
        </div>
      </section>
    </div>
  )
}

function JoinScreen({
  onJoined,
  onOpenWalk,
  visualSupportEnabled,
  onVisualSupportChange,
}: {
  onJoined: (token: string, profile: Profile, activeGroupId: string) => void;
  onOpenWalk: () => void;
  visualSupportEnabled: boolean;
  onVisualSupportChange: (enabled: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState("");
  const [isJoining, setIsJoining] = useState(false);
  const [mode, setMode] = useState<
    "choose" | "join" | "create" | "created" | "return"
  >("choose");
  const [groupName, setGroupName] = useState("");
  const [permissionCode, setPermissionCode] = useState("");
  const [returnCode, setReturnCode] = useState("");
  const normalizeEnteredReturnCode = (value: string) =>
    value.normalize("NFKC").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const [created, setCreated] = useState<{
    token: string;
    user: Profile;
    activeGroupId: string;
    groupName: string;
    inviteCode: string;
    adminReturnCode: string;
  } | null>(null);
  const [shareNote, setShareNote] = useState("");
  const [listening, setListening] = useState<"" | "name" | "code" | "group">("");
  const [listenPhase, setListenPhase] = useState<"guide" | "listen">("guide");
  const [voiceMessage, setVoiceMessage] = useState("");
  const voiceSession = useRef<VoiceSession | null>(null);
  const voiceAvailable = isVoiceSupported();
  const [profileImage, setProfileImage] = useState<{
    file: File;
    previewUrl: string;
  } | null>(null);

  useEffect(() => () => voiceSession.current?.cancel(), []);

  const stopVoice = () => {
    voiceSession.current?.cancel();
    voiceSession.current = null;
    setListening("");
  };

  const startVoice = (target: "name" | "code" | "group") => {
    stopVoice();
    setVoiceMessage("");
    setError("");
    setListenPhase("guide");
    setListening(target);
    voiceSession.current = listenOnce(
      target === "name"
        ? "お名前を言ってください。ピッと鳴ったら、「ゆきです」のようにお話しください。"
        : target === "group"
          ? "グループの名前を言ってください。ピッと鳴ったら、「木曜茶話会」のようにお話しください。"
          : "招待コードを言ってください。ピッと鳴ったら、英語と数字をゆっくりお話しください。",
      {
        onListening: () => setListenPhase("listen"),
        onResult: (text) => {
          setListening("");
          if (target === "name") {
            const spoken = normalizeName(text);
            if (spoken) setName(spoken);
            setVoiceMessage(
              "聞き取った名前を入れました。違っていたら直してください。",
            );
          } else if (target === "group") {
            const spoken = text
              .normalize("NFKC")
              .replace(/(です|と言います|といいます)[。.]?$/, "")
              .replace(/[。、.,\s]+$/g, "")
              .trim()
              .slice(0, 20);
            if (spoken) setGroupName(spoken);
            setVoiceMessage(
              "聞き取ったグループ名を入れました。違っていたら直してください。",
            );
          } else {
            setInviteCode(normalizeInviteCode(text));
            setVoiceMessage(
              "聞き取った招待コードを入れました。間違いがないか確認してください。",
            );
          }
        },
        onError: (reason) => {
          setListening("");
          setVoiceMessage(failureMessage(reason));
        },
      },
    );
  };

  const readJson = async (response: Response) => {
    const text = await response.text();
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  };

  const createFirstGroup = async (event: FormEvent) => {
    event.preventDefault();
    stopVoice();
    setError("");
    setIsJoining(true);
    try {
      const response = await fetch(`${apiRoot}/groups/create-first`, {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({
          name: name.trim(),
          groupName: groupName.trim(),
          permissionCode,
        }),
      });
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(
          result.error ??
            (response.status === 404
              ? "グループ作成の機能がサーバーに反映されていません。Edge Functionを再デプロイしてください。"
              : `グループを作れませんでした（エラー ${response.status}）。`),
        );
      }
      if (!result.token || !result.group) {
        throw new Error("作成結果を確認できませんでした。もう一度お試しください。");
      }
      setCreated({
        token: result.token,
        user: result.user ?? { name: name.trim() },
        activeGroupId: result.activeGroupId,
        groupName: result.group.name,
        inviteCode: result.group.inviteCode,
        adminReturnCode: result.adminReturnCode ?? "",
      });
      setMode("created");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "通信を確認して、もう一度お試しください。",
      );
    } finally {
      setIsJoining(false);
    }
  };

  const returnAsAdmin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const enteredName = (
      form.querySelector<HTMLInputElement>("#return-name")?.value ?? name
    )
      .normalize("NFKC")
      .replace(/[\s\u3000\u200B\uFEFF]/g, "");
    const fromField = normalizeEnteredReturnCode(
      form.querySelector<HTMLInputElement>("#return-code")?.value ?? "",
    );
    const fromState = normalizeEnteredReturnCode(returnCode);
    const enteredCode = fromField.length >= fromState.length ? fromField : fromState;
    const shownCode =
      enteredCode.length > 4
        ? `${enteredCode.slice(0, 4)}-${enteredCode.slice(4)}`
        : enteredCode;
    if (enteredCode.length !== 8) {
      setError(
        enteredCode
          ? `再入室コードは8文字です。いま読み取ったのは「${shownCode}」です。`
          : "再入室コードを入力してください。",
      );
      return;
    }
    setError("");
    setIsJoining(true);
    try {
      const response = await fetch(`${apiRoot}/groups/admin-return`, {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({ name: enteredName, returnCode: enteredCode }),
      });
      const result = await readJson(response);
      if (!response.ok) {
        throw new Error(
          result.error
            ? `${result.error}（読み取ったコード：${shownCode}）`
            : response.status === 404
              ? "サーバーが新しい機能に対応していません。Edge Functionを再デプロイしてください。"
              : `入室できませんでした（エラー ${response.status}）。`,
        );
      }
      onJoined(result.token, result.user ?? { name: name.trim() }, result.activeGroupId);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "通信を確認して、もう一度お試しください。",
      );
    } finally {
      setIsJoining(false);
    }
  };

  const copyReturnCode = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.adminReturnCode);
      setShareNote("再入室コードをコピーしました。人に見せない場所に保管してください。");
    } catch {
      setShareNote("コピーできませんでした。写真やメモで控えてください。");
    }
  };

  const shareText = created
    ? `【${created.groupName}】へのお誘いです。\nアプリ「${appName}」を開き、「初めて参加する」を押して、招待コード ${created.inviteCode} を入力してください。`
    : "";

  const copyShareText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setShareNote("案内文をコピーしました。メッセージに貼り付けて送れます。");
    } catch {
      setShareNote("コピーできませんでした。案内文を長押しして選んでください。");
    }
  };

  const shareInvite = async () => {
    try {
      await navigator.share({ text: shareText });
    } catch {
      // キャンセルや非対応のときは何もしない
    }
  };

  const join = async (event: FormEvent) => {
    event.preventDefault();
    stopVoice();
    setError("");
    setIsJoining(true);

    try {
      const response = await fetch(`${apiRoot}/join`, {
        method: "POST",
        headers: apiHeaders(),
        body: JSON.stringify({ name, inviteCode }),
      });
      const responseText = await response.text();
      let result: {
        error?: string;
        token?: string;
        user?: Profile;
        activeGroupId?: string;
      } = {};
      try {
        result = responseText ? JSON.parse(responseText) : {};
      } catch {
        if (
          response.status === 520 ||
          /origin is disallowed/i.test(responseText)
        ) {
          throw new Error(
            "参加サーバーの公開設定を更新する必要があります。Makeの設定からSupabase Edge Functionを再デプロイして、もう一度お試しください。",
          );
        }
        throw new Error(
          "参加サーバーから正しい応答を受け取れませんでした。Supabase Edge Functionを再デプロイしてください。",
        );
      }
      if (!response.ok) {
        throw new Error(result.error ?? "参加できませんでした。");
      }
      if (!result.token || !result.user || !result.activeGroupId) {        throw new Error("参加情報を確認できませんでした。もう一度お試しください。");
      }
      let user = result.user;
      if (profileImage) {
        const prepared = await compressImage(profileImage.file);
        if (prepared.size > 2 * 1024 * 1024) {
          throw new Error("参加者画像は2MB以下にしてください。");
        }
        const formData = new FormData();
        formData.append("file", prepared, prepared.name);
        const uploadResponse = await fetch(`${apiRoot}/profile/image`, {
          method: "POST",
          headers: mediaHeaders(result.token, result.activeGroupId),
          body: formData,
        });
        const uploadText = await uploadResponse.text();
        let uploadResult: { error?: string; imageUrl?: string } = {};
        try {
          uploadResult = uploadText ? JSON.parse(uploadText) : {};
        } catch {
          // A readable error is shown below for non-JSON gateway responses.
        }
        if (!uploadResponse.ok || !uploadResult.imageUrl) {
          if (uploadResponse.status === 404) {
            throw new Error(
              "参加者画像APIがサーバーに反映されていません。Makeの設定からSupabase Edge Functionを再デプロイしてください。",
            );
          }
          throw new Error(
            uploadResult.error ??
              `参加者画像を登録できませんでした（エラー ${uploadResponse.status}）。`,
          );
        }
        user = { ...user, imageUrl: uploadResult.imageUrl };
      }
      onJoined(result.token, user, result.activeGroupId);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "通信を確認して、もう一度お試しください。",
      );
    } finally {
      setIsJoining(false);
    }
  };

  return (
    <main className="join-screen">
      <section className="join-card" aria-labelledby="join-title">
        <div className="join-icon">
          <img
            alt=""
            height="38"
            src={`${import.meta.env.BASE_URL}assets/9cbab.svg`}
            width="38"
          />
        </div>
        <p className="join-eyebrow">招待された方専用</p>
        <h1 id="join-title">{appName}</h1>
        {mode === "choose" && (
          <div className="join-steps">
            <p className="join-description">
              あてはまるほうを押してください。
            </p>
            <button
              className="join-button"
              onClick={() => setMode("join")}
              type="button"
            >
              初めて参加する
            </button>
            <p className="join-hint">招待コードを教えてもらった方、または、以前参加して戻ってきた方</p>
            <button
              className="join-button join-button--secondary"
              onClick={() => setMode("create")}
              type="button"
            >
              新しくグループを作る
            </button>
            <p className="join-hint">
              茶話会を開く方（運用者から許可コードを聞いた方）
            </p>
            <button
              className="join-button join-button--secondary"
              onClick={() => setMode("return")}
              type="button"
            >
              管理者として戻る
            </button>
            <p className="join-hint">
              グループを作った方が、再入室コードで入り直すとき
            </p>
            <button
              className="join-button join-button--secondary"
              onClick={onOpenWalk}
              type="button"
            >
              🌿 おさんぽ日和をひらく
            </button>
            <p className="join-hint">体調に合わせて、散歩や充電日の記録を楽しめます。</p>
          </div>
        )}
        {mode === "create" && (
          <form onSubmit={createFirstGroup}>
            <button
              className="join-back"
              onClick={() => {
                stopVoice();
                setMode("choose");
                setError("");
                setVoiceMessage("");
              }}
              type="button"
            >
              ← もどる
            </button>
            <p className="join-description">
              ①お名前 → ②グループ名 → ③許可コード → ④作る の順に進みます。
              声でも、キーボードでも入力できます。
            </p>
            <label htmlFor="create-name">① あなたのお名前</label>
            <input
              autoComplete="name"
              id="create-name"
              maxLength={12}
              onChange={(event) => setName(event.target.value)}
              placeholder="例：ゆき"
              required
              value={name}
            />
            {voiceAvailable && (
              <button
                className="voice-fill-button"
                onClick={() =>
                  listening === "name" ? stopVoice() : startVoice("name")
                }
                type="button"
              >
                {listening === "name" ? "やめる" : "🎤 声でお名前を入れる"}
              </button>
            )}
            <label htmlFor="create-group-name">② グループの名前</label>
            <input
              id="create-group-name"
              maxLength={20}
              onChange={(event) => setGroupName(event.target.value)}
              placeholder="例：木曜茶話会"
              required
              value={groupName}
            />
            {voiceAvailable && (
              <button
                className="voice-fill-button"
                onClick={() =>
                  listening === "group" ? stopVoice() : startVoice("group")
                }
                type="button"
              >
                {listening === "group"
                  ? "やめる"
                  : "🎤 声でグループ名を入れる"}
              </button>
            )}
            <label htmlFor="create-permission">③ 許可コード</label>
            <input
              autoCapitalize="characters"
              autoComplete="off"
              id="create-permission"
              onChange={(event) => setPermissionCode(event.target.value)}
              placeholder="運用者から聞いたコード"
              required
              value={permissionCode}
            />
            <p className="join-hint">
              許可コードは声に出さず、キーボードで入力してください。
            </p>
            {listening && (
              <p className="voice-status" role="status">
                {listenPhase === "guide"
                  ? "案内を読み上げています…"
                  : "🎤 聞いています。お話しください"}
              </p>
            )}
            {voiceMessage && !listening && (
              <p className="voice-status" role="status">
                {voiceMessage}
              </p>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            {name.trim() && groupName.trim() && (
              <p className="join-confirm">
                お名前「{name.trim()}」で、グループ「{groupName.trim()}」を作ります。
                （作れるのは3つまでです）
              </p>
            )}
            <button
              className="join-button"
              disabled={
                isJoining ||
                !name.trim() ||
                !groupName.trim() ||
                !permissionCode.trim()
              }
              type="submit"
            >
              {isJoining ? "作っています…" : "④ この内容でグループを作る"}
            </button>
          </form>
        )}
        {mode === "created" && created && (
          <div className="join-steps">
            <p className="join-description">
              「{created.groupName}」ができました。次の招待コードを、参加してほしい方へ伝えてください。
            </p>
            <p className="invite-code-display" aria-label="招待コード">
              {created.inviteCode}
            </p>
            <pre className="share-preview">{shareText}</pre>
            {created.adminReturnCode && (
              <>
                <p className="join-description">
                  【管理者の方へ】あなたが次回入り直すための「再入室コード」です。人に教えず、写真やメモで必ず保管してください。
                </p>
                <p className="invite-code-display" aria-label="再入室コード">
                  {created.adminReturnCode}
                </p>
                <button
                  className="join-button join-button--secondary"
                  onClick={copyReturnCode}
                  type="button"
                >
                  再入室コードをコピーする
                </button>
              </>
            )}
            <button
              className="join-button"
              onClick={copyShareText}
              type="button"
            >
              案内文をコピーする
            </button>
            {typeof navigator.share === "function" && (
              <button
                className="join-button join-button--secondary"
                onClick={shareInvite}
                type="button"
              >
                LINEやメールで送る
              </button>
            )}
            {shareNote && (
              <p className="voice-status" role="status">
                {shareNote}
              </p>
            )}
            <p className="join-hint">
              招待コードは、あとで「グループ」の画面からも見られます。
            </p>
            <button
              className="join-button"
              onClick={() =>
                onJoined(
                  created.token,
                  created.user,
                  created.activeGroupId,
                )
              }
              type="button"
            >
              会話を始める
            </button>
          </div>
        )}
        {mode === "return" && (
          <form onSubmit={returnAsAdmin}>
            <button
              className="join-back"
              onClick={() => {
                setMode("choose");
                setError("");
              }}
              type="button"
            >
              ← もどる
            </button>
            <p className="join-description">
              ①お名前 → ②再入室コード の順に入力してください。
            </p>
            <label htmlFor="return-name">① お名前</label>
            <input
              autoComplete="name"
              id="return-name"
              maxLength={12}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
            <label htmlFor="return-code">② 再入室コード</label>
            <input
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              className="invite-code-input"
              id="return-code"
              inputMode="text"
              onChange={(event) =>
                setReturnCode(
                  event.target.value
                    .normalize("NFKC")
                    .toUpperCase()
                    .replace(/[^A-Z0-9-]/g, ""),
                )
              }
              placeholder="例：ABCD-1234"
              spellCheck={false}
              value={returnCode}
            />
            <p className="join-hint">
              再入室コードは声に出さず、キーボードで入力してください。
            </p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="join-button"
              disabled={isJoining || !name.trim() || !returnCode.trim()}
              type="submit"
            >
              {isJoining ? "確認しています…" : "③ 管理者として入る"}
            </button>
          </form>
        )}
        {mode === "join" && (
        <form onSubmit={join}>
          <button
            className="join-back"
            onClick={() => {
              stopVoice();
              setMode("choose");
              setError("");
              setVoiceMessage("");
            }}
            type="button"
          >
            ← もどる
          </button>
          <p className="join-description">
            ①お名前 → ②招待コード → ③参加する の順に進みます。
            声でも、キーボードでも入力できます。
          </p>
          <label htmlFor="display-name">① お名前</label>
          <input
            autoComplete="name"
            id="display-name"
            maxLength={12}
            onChange={(event) => setName(event.target.value)}
            placeholder="例：ゆき"
            required
            value={name}
          />
          {voiceAvailable && (
            <button
              className="voice-fill-button"
              onClick={() =>
                listening === "name" ? stopVoice() : startVoice("name")
              }
              type="button"
            >
              {listening === "name"
                ? "やめる"
                : "🎤 声でお名前を入れる"}
            </button>
          )}
          <label htmlFor="invite-code">② 招待コード（6文字）</label>
          <input
            autoCapitalize="characters"
            autoComplete="off"
            className="invite-code-input"
            id="invite-code"
            onChange={(event) =>
              setInviteCode(event.target.value.toUpperCase().replace(/\s/g, ""))
            }
            placeholder="例：AB23CD"
            required
            value={inviteCode}
          />
          {voiceAvailable && (
            <button
              className="voice-fill-button"
              onClick={() =>
                listening === "code" ? stopVoice() : startVoice("code")
              }
              type="button"
            >
              {listening === "code" ? "やめる" : "🎤 声で招待コードを入れる"}
            </button>
          )}
          {listening && (
            <p className="voice-status" role="status">
              {listenPhase === "guide"
                ? "案内を読み上げています…"
                : "🎤 聞いています。お話しください"}
            </p>
          )}
          {voiceMessage && !listening && (
            <p className="voice-status" role="status">
              {voiceMessage}
            </p>
          )}
          {!voiceAvailable && (
            <p className="voice-status">
              この端末では声の入力は使えません。キーボードで入力してください。
            </p>
          )}
          <label htmlFor="profile-image">参加者画像（任意・1枚）</label>
          <input
            accept="image/jpeg,image/png,image/webp"
            className="profile-image-input"
            id="profile-image"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              if (profileImage) URL.revokeObjectURL(profileImage.previewUrl);
              setProfileImage({
                file,
                previewUrl: URL.createObjectURL(file),
              });
            }}
            type="file"
          />
          {profileImage && (
            <div className="profile-image-preview">
              <img alt="登録する参加者画像" src={profileImage.previewUrl} />
              <button
                onClick={() => {
                  URL.revokeObjectURL(profileImage.previewUrl);
                  setProfileImage(null);
                }}
                type="button"
              >
                画像を外す
              </button>
            </div>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {name.trim() && inviteCode.trim() && (
            <p className="join-confirm">
              お名前「{name.trim()}」、招待コード「{inviteCode.trim()}」で参加します。
            </p>
          )}
          <button
            className="join-button"
            disabled={isJoining || !name.trim() || !inviteCode.trim()}
            type="submit"
          >
            {isJoining ? "確認しています…" : "③ この内容で参加する"}
          </button>
        </form>
        )}
        <label className="visual-support-setting">
          <span>
            <strong>視覚サポート</strong>
            <small>起動・新着メッセージ・電話の着信を読み上げます</small>
          </span>
          <input
            checked={visualSupportEnabled}
            onChange={(event) =>
              onVisualSupportChange(event.target.checked)
            }
            type="checkbox"
          />
        </label>
        <p className="join-note">
          この端末には表示名と参加情報だけが保存されます。使いやすさの改善のため、
          会話内容やお名前を含まない操作回数を記録します。
        </p>
      </section>
    </main>
  );
}

const appIconUrl = `${import.meta.env.BASE_URL}pwa-icon-192.png`;
let faviconImage: Promise<HTMLImageElement | null> | null = null;
let faviconRequest = 0;
let osBadgeNeedsGesture = false;

function loadAppIcon() {
  if (!faviconImage) {
    faviconImage = new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = appIconUrl;
    });
  }
  return faviconImage;
}

async function applyDesktopFaviconBadge(count: number) {
  if (!isDesktopDevice()) return;
  const request = ++faviconRequest;
  const image = await loadAppIcon();
  if (request !== faviconRequest) return;
  let href = appIconUrl;
  if (image && count > 0) {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(image, 0, 0, 64, 64);
      const label = count > 99 ? "99+" : String(count);
      const radius = label.length > 2 ? 22 : 20;
      context.beginPath();
      context.arc(64 - radius, radius, radius, 0, Math.PI * 2);
      context.fillStyle = "#b94b43";
      context.fill();
      context.lineWidth = 4;
      context.strokeStyle = "#ffffff";
      context.stroke();
      context.fillStyle = "#ffffff";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.font = `700 ${label.length > 2 ? 16 : 24}px sans-serif`;
      context.fillText(label, 64 - radius, radius + 1);
      try {
        href = canvas.toDataURL("image/png");
      } catch {
        href = appIconUrl;
      }
    }
  }
  const link =
    document.querySelector<HTMLLinkElement>("link#sawakai-favicon") ??
    document.querySelector<HTMLLinkElement>("link[rel='icon']");
  if (!link) return;
  // 要素を作り直すと、Chromeはタブのアイコンを更新しない
  if (link.getAttribute("href") === href) return;
  link.type = "image/png";
  link.href = href;
}

let osBadgeDesired = 0;
let osBadgeApplied = -1;
let osBadgeChain: Promise<void> = Promise.resolve();

function applyOsAppBadge(count: number) {
  osBadgeDesired = count;
  const run = osBadgeChain.then(flushOsAppBadge);
  osBadgeChain = run.then(
    () => undefined,
    () => undefined,
  );
}

async function flushOsAppBadge() {
  const badgeNavigator = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  while (osBadgeApplied !== osBadgeDesired) {
    const count = osBadgeDesired;
    try {
      if (count > 0) {
        if (!badgeNavigator.setAppBadge) return;
        await badgeNavigator.setAppBadge(count);
      } else if (badgeNavigator.clearAppBadge) {
        await badgeNavigator.clearAppBadge();
      }
      if (count === osBadgeDesired) {
        osBadgeApplied = count;
        osBadgeNeedsGesture = false;
      }
    } catch (error) {
      const name = error instanceof DOMException ? error.name : "";
      osBadgeNeedsGesture =
        count > 0 && (name === "NotAllowedError" || name === "SecurityError");
      return;
    }
  }
}

export default function App() {
  const [showWalking, setShowWalking] = useState(false);
  const [scrollChatToEnd, setScrollChatToEnd] = useState(false);
  const [showLatestJump, setShowLatestJump] = useState(false);
  const [visualSupportEnabled, setVisualSupportEnabled] = useState(
    () => localStorage.getItem(visualSupportStorageKey) === "enabled",
  );
  const [headerToolsCollapsed, setHeaderToolsCollapsed] = useState(false);
  const [iphonePlainVoice, setIphonePlainVoice] = useState(false);
  const iphonePlainVoiceRef = useRef(false);
  iphonePlainVoiceRef.current = iphonePlainVoice;
  const [iphoneTapGuide, setIphoneTapGuide] = useState(false);
  const [iphoneChatRetap, setIphoneChatRetap] = useState(false);
  const [iphoneChatTapReady, setIphoneChatTapReady] = useState(false);
  const [iphoneSpeechReady, setIphoneSpeechReady] = useState(
    () =>
      !isIphoneDevice() ||
      localStorage.getItem(visualSupportStorageKey) !== "enabled",
  );
  const visualSupportEnabledRef = useRef(visualSupportEnabled);
  visualSupportEnabledRef.current = visualSupportEnabled;
  const shouldAnnounceStartupRef = useRef(visualSupportEnabled);
  const pendingGuideRef = useRef<string | null>(null);
  const guideReadyRef = useRef(false);
  const guideSignalRef = useRef(false);
  const missedCountRef = useRef(0);
  const armChatStartRef = useRef<() => void>(() => undefined);
  const startChatListenRef = useRef<() => void>(() => undefined);
  const flushGuide = () => {
    const text = pendingGuideRef.current;
    if (!text || !guideReadyRef.current) return;
    pendingGuideRef.current = null;
    if (text === visualStartupAnnouncement) {
      speakOrRetry(text);
      armChatStartRef.current();
    } else speakJapanese(text);
  };
  const handleGuideReady = (ready: boolean) => {
    guideSignalRef.current = true;
    guideReadyRef.current = ready;
    if (ready) flushGuide();
  };
  const stopVisualGuidance = () => {
    const stopped = endVisualGuidance();
    pendingGuideRef.current = null;
    return stopped;
  };
  const [token, setToken] = useState(
    () => localStorage.getItem(sessionStorageKey) ?? "",
  );
  const [profile, setProfile] = useState<Profile | null>(loadStoredProfile);
  const [activeGroupId, setActiveGroupId] = useState(
    () => localStorage.getItem(activeGroupStorageKey) ?? "weekend-meal",
  );
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [showGroups, setShowGroups] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupPermission, setNewGroupPermission] = useState("");
  const [newGroupImage, setNewGroupImage] = useState<{
    file: File;
    previewUrl: string;
  } | null>(null);
  const [joinGroupCode, setJoinGroupCode] = useState("");
  const [groupSwitcherError, setGroupSwitcherError] = useState("");
  const [isChangingGroups, setIsChangingGroups] = useState(false);
  const [selectedMedia, setSelectedMedia] = useState<{
    file: File;
    previewUrl: string;
    kind: "image" | "video";
  } | null>(null);
  const [isSendingMedia, setIsSendingMedia] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(Boolean(token));
  const [isPositioningMessages, setIsPositioningMessages] = useState(
    Boolean(token),
  );
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [replyMode, setReplyModeState] = useState<ReplyMode>(() => {
    const saved = localStorage.getItem(replyModeStorageKey);
    return saved === "voice" || saved === "write" ? saved : "ai";
  });
  const [isReplyPanelOpen, setIsReplyPanelOpen] = useState(false);
  const [isSpeakingDraft, setIsSpeakingDraft] = useState(false);
  const [voiceAutoMode, setVoiceAutoMode] = useState(false);
  const [voiceConfirmationAutoStart, setVoiceConfirmationAutoStart] = useState(false);
  const [voiceInputStatus, setVoiceInputStatus] = useState("");
  const [voiceInputBusy, setVoiceInputBusy] = useState(false);
  const [voiceCancelSignal, setVoiceCancelSignal] = useState(0);
  const [assistedVoiceRestart, setAssistedVoiceRestart] = useState(0);
  const assistedVoiceStartRef = useRef<(() => void) | null>(null);
  const assistedShortCueRef = useRef(false);
  const voiceAutoModeRef = useRef(voiceAutoMode);
  voiceAutoModeRef.current = voiceAutoMode;
  const voicePanelRef = useRef(false);
  voicePanelRef.current = replyMode === "voice" && isReplyPanelOpen;
  const [draft, setDraft] = useState("");
  const [pendingMessage, setPendingMessage] = useState("");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showLeaveConfirmation, setShowLeaveConfirmation] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sentNotice, setSentNotice] = useState(false);
  const [suggestions, setSuggestions] =
    useState<string[]>(fallbackSuggestions);
  const [suggestionError, setSuggestionError] = useState("");
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [members, setMembers] = useState<Member[]>([]);
  const [inviteCode, setInviteCode] = useState("");
  const [adminReturnCode, setAdminReturnCode] = useState("");
  const [groupName, setGroupName] = useState(appName);
  const [groupNameDraft, setGroupNameDraft] = useState(appName);
  const [groupImageUrl, setGroupImageUrl] = useState("");
  const [showGroup, setShowGroup] = useState(false);
  const [groupView, setGroupView] = useState<"settings" | "members">("settings");
  const groupsSheet = useSheetDrag(() => {
    if (activeGroupId) setShowGroups(false);
  });
  const groupSheet = useSheetDrag(() => setShowGroup(false));
  const locationSharing = useLocationSharing(token, activeGroupId, showGroup);
  const [leavingError, setLeavingError] = useState("");
  const [isLeaving, setIsLeaving] = useState(false);
  const [showBrain, setShowBrain] = useState(false);
  const [showVoice, setShowVoice] = useState(false);
  const showVoiceRef = useRef(showVoice);
  showVoiceRef.current = showVoice;
  const [voiceAutoJoin, setVoiceAutoJoin] = useState(false);
  const [showDirectCall, setShowDirectCall] = useState(false);
  const [directAssistedPick, setDirectAssistedPick] = useState(false);
  const [showDocuments, setShowDocuments] = useState(false);
  const homeAwayRef = useRef(false);
  const skipHomeReturnSpeechRef = useRef(false);
  const [dmListening, setDmListening] = useState(true);
  const [dmInCall, setDmInCall] = useState(false);
  const dmInCallRef = useRef(dmInCall);
  dmInCallRef.current = dmInCall;
  const [dmIncoming, setDmIncoming] = useState(false);
  const dmIncomingRef = useRef(false);
  dmIncomingRef.current = dmIncoming;
  useEffect(() => {
    const away =
      showVoice ||
      showWalking ||
      showBrain ||
      showDocuments ||
      showGroup ||
      (visualSupportEnabled && isReplyPanelOpen);
    const wasAway = homeAwayRef.current;
    homeAwayRef.current = away;
    if (!wasAway || away) return;
    if (skipHomeReturnSpeechRef.current) {
      skipHomeReturnSpeechRef.current = false;
      return;
    }
    if (!visualSupportEnabled || !token || !profile) return;
    if (showDirectCall || dmInCallRef.current || dmIncomingRef.current) return;
    speakJapanese(visualReturnHome);
  }, [
    showVoice,
    showWalking,
    showBrain,
    showDocuments,
    showGroup,
    isReplyPanelOpen,
    visualSupportEnabled,
    token,
    profile,
    showDirectCall,
  ]);
  const openAssistedVoiceRef = useRef<() => void>(() => undefined);
  const iphoneChatArmedRef = useRef(false);
  const iphoneChatListenRef = useRef<{ stop: () => void } | null>(null);
  const iphoneHeldListenRef = useRef<{
    stop: () => void;
    prime: () => void;
    arm: () => void;
    listenNow: () => void;
  } | null>(null);
  const iphoneChatWindowRef = useRef(false);
  const iphoneChatAcceptRef = useRef(false);
  const iphoneMicLostRef = useRef(false);
  const iphoneChatMatchedRef = useRef(false);
  const iphoneListenFromRetapRef = useRef(false);
  const iphoneRetapShownRef = useRef(false);
  const iphoneWindowTimerRef = useRef(0);
  const finishChatWindowRef = useRef<() => void>(() => undefined);
  const showIphoneRetapRef = useRef<() => void>(() => undefined);
  const stopStartupChoiceRef = useRef<() => void>(() => undefined);
  const startupActiveRef = useRef(false);
  const startupDoneRef = useRef(false);
  const startupRetryRef = useRef(false);
  const startupHeardRef = useRef<(text: string) => void>(() => undefined);
  const startupMissRef = useRef<() => void>(() => undefined);
  const startupFailRef = useRef<() => void>(() => undefined);
  const [dmMissedCount, setDmMissedCount] = useState(0);
  const [dmCallsLeft, setDmCallsLeft] = useState<number | null>(null);
  const [dmPeer, setDmPeer] = useState<string | null>(null);
  const dmControlRef = useRef<DirectCallControl | null>(null);
  const [isRotatingCode, setIsRotatingCode] = useState(false);
  const [inviteShareNote, setInviteShareNote] = useState("");
  const [isSavingGroupName, setIsSavingGroupName] = useState(false);
  const [isSavingProfileImage, setIsSavingProfileImage] = useState(false);
  const [isSavingGroupImage, setIsSavingGroupImage] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [canDeleteGroup, setCanDeleteGroup] = useState(false);
  const [showDeleteGroup, setShowDeleteGroup] = useState(false);
  const [isDeletingGroup, setIsDeletingGroup] = useState(false);
  const [memberActionName, setMemberActionName] = useState("");
  const [groupError, setGroupError] = useState("");
  const [unreadIds, setUnreadIds] = useState<string[]>([]);
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    () =>
      localStorage.getItem(notificationStorageKey) === "enabled" &&
      "Notification" in window &&
      Notification.permission === "granted",
  );
  const [isNotificationBusy, setIsNotificationBusy] = useState(false);
  const [notificationMessage, setNotificationMessage] = useState("");
  const [showNotificationSettings, setShowNotificationSettings] =
    useState(false);
  const [notificationPreview, setNotificationPreview] = useState(
    () => localStorage.getItem(notificationPreviewStorageKey) !== "hidden",
  );
  const [notifySystemMessages, setNotifySystemMessages] = useState(
    () => localStorage.getItem(notificationSystemStorageKey) !== "disabled",
  );
  const [quietHours, setQuietHours] = useState(
    () => localStorage.getItem(quietHoursStorageKey) === "enabled",
  );
  const [appBadgeEnabled, setAppBadgeEnabled] = useState(
    () => localStorage.getItem(appBadgeStorageKey) !== "disabled",
  );
  const [canInstall, setCanInstall] = useState(false);
  const [showInstallInstructions, setShowInstallInstructions] = useState(false);
  const [showRetentionNotice, setShowRetentionNotice] = useState(false);
  const [isInstalled, setIsInstalled] = useState(
    () => window.matchMedia("(display-mode: standalone)").matches,
  );
  const [analyticsEnabled, setAnalyticsEnabled] = useState(
    () => localStorage.getItem(analyticsStorageKey) !== "disabled",
  );
  const [analyticsSummary, setAnalyticsSummary] = useState<
    Record<string, number>
  >({});
  const [textSize, setTextSizeState] = useState<"small" | "normal" | "large">(
    () => {
      const stored = localStorage.getItem(textSizeStorageKey);
      return stored === "small" || stored === "large" ? stored : "normal";
    },
  );
  const [themeColor, setThemeColor] = useState<ThemeColor>(() => {
    const stored = localStorage.getItem(themeStorageKey);
    return stored === "pink" || stored === "blue" || stored === "black"
      ? stored
      : "green";
  });
  const [pendingSend, setPendingSend] = useState<ChatMessage | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const voiceDraftRef = useRef<HTMLTextAreaElement>(null);
  const confirmationHeadingRef = useRef<HTMLHeadingElement>(null);
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const pendingTimerRef = useRef<number | null>(null);
  const installPromptRef = useRef<InstallPromptEvent | null>(null);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedMessagesRef = useRef(false);
  const notificationsEnabledRef = useRef(notificationsEnabled);
  const notificationPreviewRef = useRef(notificationPreview);
  const notifySystemMessagesRef = useRef(notifySystemMessages);
  const quietHoursRef = useRef(quietHours);
  const groupNameRef = useRef(groupName);
  const profileRef = useRef(profile);
  const groupUnreadRef = useRef<Record<string, number>>({});
  const unreadIdsRef = useRef<string[]>([]);
  const oldestMessageIdRef = useRef("");
  const isLoadingOlderRef = useRef(false);

  notificationsEnabledRef.current = notificationsEnabled;
  notificationPreviewRef.current = notificationPreview;
  notifySystemMessagesRef.current = notifySystemMessages;
  quietHoursRef.current = quietHours;
  groupNameRef.current = groupName;
  profileRef.current = profile;
  const totalGroupUnread = groups.reduce(
    (total, group) => total + (group.unreadCount ?? 0),
    0,
  );
  const directCallAttention = dmMissedCount + (dmIncoming ? 1 : 0);
  const otherGroupCallAttention = groups.reduce((total, group) => {
    if (group.id === activeGroupId) return total;
    return total + (group.callAttention ?? 0);
  }, 0);
  const appIconBadgeCount =
    totalGroupUnread + directCallAttention + otherGroupCallAttention;

  const leaveSession = () => {
    localStorage.removeItem(sessionStorageKey);
    localStorage.removeItem(profileStorageKey);
    localStorage.removeItem(activeGroupStorageKey);
    setToken("");
    setProfile(null);
    setMessages([]);
  };

  const loadMessages = async (quiet = false) => {
    if (!token) return;
    if (!quiet) {
      setIsLoading(true);
      setIsPositioningMessages(true);
    }

    try {
      const response = await fetch(`${apiRoot}/messages?limit=30`, {
        headers: apiHeaders(token, activeGroupId),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) {
        leaveSession();
        return;
      }
      if (response.status === 404) {
        throw new Error(
          "会話サーバーが更新されていません。Supabase Edge Functionを再デプロイしてください。",
        );
      }
      if (!response.ok) throw new Error(result.error ?? "会話を読み込めません。");
      const nextMessages = result.messages as ChatMessage[];
      const incoming = nextMessages.filter(
        (message) => !knownMessageIdsRef.current.has(message.id),
      );
      if (hasLoadedMessagesRef.current && incoming.length && document.hidden) {
        const unread = incoming.filter(
          (message) => message.sender !== profileRef.current?.name,
        );
        if (unread.length) {
          setUnreadIds((current) => {
            const next = [
              ...new Set([...current, ...unread.map((message) => message.id)]),
            ];
            unreadIdsRef.current = next;
            return next;
          });
          const latest = unread.at(-1);
          if (
            latest &&
            notificationsEnabledRef.current &&
            "Notification" in window &&
            Notification.permission === "granted" &&
            (latest.kind !== "system" || notifySystemMessagesRef.current) &&
            !(
              quietHoursRef.current &&
              (new Date().getHours() >= 20 || new Date().getHours() < 8)
            )
          ) {
            void showSystemNotification(
              groupNameRef.current,
              notificationPreviewRef.current
                ? latest.kind === "system"
                  ? latest.text
                  : `${latest.sender}さん: ${latest.text}`
                : "新しいメッセージが届きました。",
              latest.id,
            );
          }
        }
      }
      const wasFirstLoad = !hasLoadedMessagesRef.current;
      if (
        !wasFirstLoad &&
        visualSupportEnabledRef.current &&
        !document.hidden &&
        !dmInCallRef.current &&
        !showVoiceRef.current
      ) {
        const received = incoming.filter(
          (message) => message.sender !== profileRef.current?.name,
        )
        const latest = received.at(-1)
        if (latest) {
          speakJapanese(
            `新しいメッセージです。${latest.sender}さんから。${latest.text}`,
          )
        }
      }
      hasLoadedMessagesRef.current = true;
      setMessages((current) => {
        const merged = wasFirstLoad
          ? nextMessages
          : mergeUniqueMessages(current, nextMessages);
        knownMessageIdsRef.current = new Set(
          merged.map((message) => message.id),
        );
        oldestMessageIdRef.current = merged.at(0)?.id ?? "";
        return merged;
      });
      if (wasFirstLoad) {
        setHasOlderMessages(result.hasMore === true);
      }
      setProfile(result.user);
      setLoadError("");
      if (
        !document.hidden &&
        (wasFirstLoad ||
          (incoming.length > 0 && unreadIdsRef.current.length === 0))
      ) {
        void markActiveGroupRead();
      }
    } catch (reason) {
      if (!quiet) {
        setIsPositioningMessages(false);
        const isFetchFailure =
          reason instanceof TypeError &&
          /failed to fetch|networkerror/i.test(reason.message);
        setLoadError(
          isFetchFailure
            ? "会話サーバーに接続できません。Supabase Edge Functionを再デプロイしてから、もう一度お試しください。"
            : reason instanceof Error
            ? reason.message
            : "会話を読み込めませんでした。通信状況をご確認ください。",
        );
      }
    } finally {
      if (!quiet) setIsLoading(false);
    }
  };

  const loadOlderMessages = async () => {
    const before = oldestMessageIdRef.current;
    if (
      !token ||
      !before ||
      !hasOlderMessages ||
      isLoadingOlderRef.current ||
      isLoading
    ) {
      return;
    }
    isLoadingOlderRef.current = true;
    setIsLoadingOlder(true);
    const previousHeight = document.documentElement.scrollHeight;
    try {
      const response = await fetch(
        `${apiRoot}/messages?limit=30&before=${encodeURIComponent(before)}`,
        { headers: apiHeaders(token, activeGroupId) },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error ?? "過去の会話を読み込めませんでした。");
      }
      const olderMessages = result.messages as ChatMessage[];
      setMessages((current) => {
        const merged = mergeUniqueMessages(olderMessages, current);
        knownMessageIdsRef.current = new Set(
          merged.map((message) => message.id),
        );
        oldestMessageIdRef.current = merged.at(0)?.id ?? "";
        return merged;
      });
      setHasOlderMessages(result.hasMore === true);
      window.requestAnimationFrame(() => {
        const addedHeight =
          document.documentElement.scrollHeight - previousHeight;
        window.scrollBy({ top: addedHeight, behavior: "auto" });
      });
    } catch (reason) {
      setLoadError(
        reason instanceof Error
          ? reason.message
          : "過去の会話を読み込めませんでした。",
      );
    } finally {
      isLoadingOlderRef.current = false;
      setIsLoadingOlder(false);
    }
  };

  const loadGroup = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${apiRoot}/group`, {
        headers: apiHeaders(token, activeGroupId),
        cache: "no-store",
      });
      const result = await response.json();
      if (response.status === 401) {
        leaveSession();
        return;
      }
      if (!response.ok) throw new Error(result.error);
      setMembers(result.members);
      setInviteCode(result.inviteCode);
      setAdminReturnCode(result.adminReturnCode ?? "");
      setGroupName(result.name);
      setGroupNameDraft(result.name);
      setGroupImageUrl(result.imageUrl ?? "");
      setIsAdmin(result.isAdmin === true);
      setCanDeleteGroup(
        result.isAdmin === true && result.canDelete === true,
      );
      setGroupError("");
    } catch {
      setGroupError("参加者情報を読み込めませんでした。");
    }
  };

  const loadGroups = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${apiRoot}/groups`, {
        headers: apiHeaders(token, activeGroupId),
        cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const nextGroups = (result.groups ?? []) as GroupSummary[];
      if (Object.keys(groupUnreadRef.current).length) {
        for (const group of nextGroups) {
          const previous = groupUnreadRef.current[group.id] ?? 0;
          const current = group.unreadCount ?? 0;
          if (
            group.id !== activeGroupId &&
            current > previous &&
            group.latestMessage &&
            notificationsEnabledRef.current &&
            "Notification" in window &&
            Notification.permission === "granted" &&
            (group.latestMessage.kind !== "system" ||
              notifySystemMessagesRef.current) &&
            !(
              quietHoursRef.current &&
              (new Date().getHours() >= 20 || new Date().getHours() < 8)
            )
          ) {
            void showSystemNotification(
              group.name,
              notificationPreviewRef.current
                ? group.latestMessage.hasAttachment
                  ? `${group.latestMessage.sender}さんからファイルが届きました。`
                  : `${group.latestMessage.sender}さん: ${group.latestMessage.text}`
                : "新しいメッセージが届きました。",
              `group-${group.id}`,
            );
          }
        }
      }
      groupUnreadRef.current = Object.fromEntries(
        nextGroups.map((group) => [group.id, group.unreadCount ?? 0]),
      );
      setGroups(nextGroups);
      setGroupSwitcherError("");
    } catch {
      setGroupSwitcherError("グループ一覧を読み込めませんでした。");
    }
  };

  const markActiveGroupRead = async () => {
    if (!token || !activeGroupId) return;
    setUnreadIds([]);
    unreadIdsRef.current = [];
    setGroups((current) =>
      current.map((group) =>
        group.id === activeGroupId ? { ...group, unreadCount: 0 } : group,
      ),
    );
    groupUnreadRef.current[activeGroupId] = 0;
    try {
      await fetch(`${apiRoot}/groups/read`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      });
      setGroups((current) =>
        current.map((group) =>
          group.id === activeGroupId ? { ...group, unreadCount: 0 } : group,
        ),
      );
    } catch {
      // Read markers are retried when the group is opened again.
    }
  };

  const loadAnalyticsSummary = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${apiRoot}/analytics/summary`, {
        headers: apiHeaders(token, activeGroupId),
        cache: "no-store",
      });
      const result = await response.json();
      if (response.ok) setAnalyticsSummary(result.counts ?? {});
    } catch {
      // Analytics must never block the chat experience.
    }
  };

  const trackEvent = (event: string) => {
    if (!analyticsEnabled || !token) return;
    setAnalyticsSummary((current) => ({
      ...current,
      [event]: (current[event] ?? 0) + 1,
    }));
    void fetch(`${apiRoot}/analytics/events`, {
      method: "POST",
      headers: apiHeaders(token, activeGroupId),
      body: JSON.stringify({ event }),
    }).catch(() => undefined);
  };

  const loadSuggestions = async (manual = false) => {
    if (!token) return;
    setIsLoadingSuggestions(true);
    setSuggestionError(manual ? "AIで作り直しています…" : "");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);

    try {
      const latestId = messages.at(-1)?.id ?? Date.now().toString();
      const response = await fetch(
        `${apiRoot}/suggestions?message=${encodeURIComponent(latestId)}&retry=${Date.now()}`,
        {
          headers: apiHeaders(token, activeGroupId),
          signal: controller.signal,
          cache: "no-store",
        },
      );
      const result = await response.json();
      if (response.status === 401) {
        leaveSession();
        return;
      }
      if (!response.ok) {
        throw new Error(result.error ?? "返信案を作れませんでした。");
      }
      setSuggestions(result.suggestions);
      setSuggestionError(
        result.source === "fallback"
          ? "AIが利用できないため、会話に合わせた例文を表示しています"
          : "",
      );
    } catch (reason) {
      setSuggestions((current) =>
        current.length ? current : fallbackSuggestions,
      );
      setSuggestionError("例文を表示しています");
    } finally {
      window.clearTimeout(timeout);
      setIsLoadingSuggestions(false);
    }
  };

  useEffect(() => {
    if (!token || !activeGroupId) return;
    setMessages([]);
    setIsPositioningMessages(true);
    setIsLoadingOlder(false);
    isLoadingOlderRef.current = false;
    setHasOlderMessages(false);
    setUnreadIds([]);
    unreadIdsRef.current = [];
    setSuggestions(fallbackSuggestions);
    knownMessageIdsRef.current = new Set();
    oldestMessageIdRef.current = "";
    hasLoadedMessagesRef.current = false;
    void loadMessages();
    void loadGroup();
    void loadGroups();
    void loadAnalyticsSummary();
    const interval = window.setInterval(() => void loadMessages(true), 4000);
    const groupInterval = window.setInterval(() => {
      void loadGroup();
      void loadGroups();
    }, 30000);
    return () => {
      window.clearInterval(interval);
      window.clearInterval(groupInterval);
    };
  }, [token, activeGroupId]);

  useEffect(() => {
    if (!showGroup || !token || !activeGroupId) return;
    const interval = window.setInterval(() => void loadGroup(), 5000);
    return () => window.clearInterval(interval);
  }, [showGroup, token, activeGroupId]);

  const latestMessageId = pendingSend?.id ?? messages.at(-1)?.id;
  useLayoutEffect(() => {
    if (showWalking || !scrollChatToEnd) return;
    const scrollToLatest = () => {
      messageEndRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    };
    scrollToLatest();
    const timers = [50, 300, 900].map((delay) =>
      window.setTimeout(scrollToLatest, delay),
    );
    const images = document.querySelectorAll<HTMLImageElement>(".message-media");
    const lastImage = images[images.length - 1];
    lastImage?.addEventListener("load", scrollToLatest);
    const done = window.setTimeout(() => setScrollChatToEnd(false), 1000);
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      window.clearTimeout(done);
      lastImage?.removeEventListener("load", scrollToLatest);
    };
  }, [showWalking, scrollChatToEnd, messages.length]);
  useLayoutEffect(() => {
    if (isLoading || !isPositioningMessages || !messageEndRef.current) return;
    messageEndRef.current.scrollIntoView({ behavior: "auto", block: "end" });
    setIsPositioningMessages(false);
  }, [isLoading, isPositioningMessages, messages.length]);

  useEffect(() => {
    const updateLatestJump = () => {
      const remaining =
        document.documentElement.scrollHeight -
        window.scrollY -
        window.innerHeight;
      const away =
        !isLoading && !isPositioningMessages && remaining > 200;
      setShowLatestJump((current) => (current === away ? current : away));
    };
    updateLatestJump();
    window.addEventListener("scroll", updateLatestJump, { passive: true });
    window.addEventListener("resize", updateLatestJump);
    return () => {
      window.removeEventListener("scroll", updateLatestJump);
      window.removeEventListener("resize", updateLatestJump);
    };
  }, [isLoading, isPositioningMessages, messages.length]);

  useEffect(() => {
    const handleHistoryScroll = () => {
      if (
        window.scrollY <= 160 &&
        hasLoadedMessagesRef.current &&
        hasOlderMessages &&
        !isLoadingOlder &&
        !isLoading
      ) {
        void loadOlderMessages();
      }
    };
    window.addEventListener("scroll", handleHistoryScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleHistoryScroll);
  }, [
    activeGroupId,
    hasOlderMessages,
    isLoading,
    isLoadingOlder,
    messages.at(0)?.id,
  ]);

  useEffect(() => {
    if (latestMessageId) void loadSuggestions();
  }, [latestMessageId]);

  useEffect(() => {
    if (!latestMessageId) return;
    if (isPositioningMessages) return;
    if (document.hidden || unreadIds.length) return;
    window.requestAnimationFrame(() => {
      messageEndRef.current?.scrollIntoView({
        behavior: isLoading ? "auto" : "smooth",
        block: "end",
      });
    });
  }, [
    latestMessageId,
    isLoading,
    isPositioningMessages,
    unreadIds.length,
  ]);

  useEffect(() => {
    const pageTitle = `${groupName}｜${appName}`;
    document.title = appIconBadgeCount
      ? `(${appIconBadgeCount}) ${pageTitle}`
      : pageTitle;
    const applyBadge = () => {
      const badgeCount = appBadgeEnabled ? appIconBadgeCount : 0;
      void applyDesktopFaviconBadge(badgeCount);
      void applyOsAppBadge(badgeCount);
      if ("serviceWorker" in navigator) {
        void navigator.serviceWorker.ready
          .then((registration) =>
            registration.active?.postMessage({
              type: "SAWAKAI_BADGE_SYNC",
              count: badgeCount,
            }),
          )
          .catch(() => undefined);
      }
    };
    applyBadge();
    const handleVisibility = () => {
      if (document.hidden) return;
      // Windowsは開いているウィンドウにだけ数字を描く。再表示のたびに付け直す
      osBadgeApplied = -1;
      applyBadge();
    };
    const retryOsBadge = () => {
      if (!osBadgeNeedsGesture) return;
      osBadgeApplied = -1;
      applyBadge();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    document.addEventListener("pointerdown", retryOsBadge);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      document.removeEventListener("pointerdown", retryOsBadge);
    };
  }, [appBadgeEnabled, appIconBadgeCount, groupName]);

  useEffect(() => {
    if (!token || !activeGroupId || showWalking) return;
    let timer = 0;
    const sendAttendance = () => {
      if (document.hidden) return;
      void fetch(`${apiRoot}/group/attendance`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      }).catch(() => undefined);
    };
    const startAttendance = () => {
      if (document.hidden) return;
      sendAttendance();
      window.clearInterval(timer);
      timer = window.setInterval(sendAttendance, 20_000);
    };
    const handleAttendanceVisibility = () => {
      if (document.hidden) {
        window.clearInterval(timer);
        return;
      }
      startAttendance();
    };
    startAttendance();
    document.addEventListener("visibilitychange", handleAttendanceVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener(
        "visibilitychange",
        handleAttendanceVisibility,
      );
    };
  }, [token, activeGroupId, showWalking]);

  useEffect(() => {
    const handleVisibility = () => {
      if (!document.hidden) {
        void loadGroups();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, [token, activeGroupId]);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const handlePushMessage = (event: MessageEvent) => {
      if (event.data?.type !== "SAWAKAI_PUSH_RECEIVED") return;
      void loadGroups();
      void loadMessages(true);
    };
    navigator.serviceWorker.addEventListener("message", handlePushMessage);
    return () =>
      navigator.serviceWorker.removeEventListener(
        "message",
        handlePushMessage,
      );
  }, [token, activeGroupId]);

  useEffect(() => {
    if (
      !token ||
      !notificationsEnabled ||
      !("Notification" in window) ||
      Notification.permission !== "granted"
    ) {
      return;
    }
    void registerPushSubscription().catch((reason) => {
      setNotificationMessage(
        reason instanceof Error
          ? reason.message
          : "バックグラウンド通知を準備できませんでした。",
      );
    });
  }, [token, activeGroupId]);

  useEffect(() => {
    if (isReplyPanelOpen && replyMode === "write") inputRef.current?.focus();
  }, [isReplyPanelOpen, replyMode]);

  useEffect(() => {
    if (!isReplyPanelOpen && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setIsSpeakingDraft(false);
    }
  }, [isReplyPanelOpen]);

  useEffect(
    () => () => {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    },
    [],
  );

  useEffect(
    () => () => {
      if (pendingTimerRef.current) {
        window.clearTimeout(pendingTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const capturePrompt = (event: Event) => {
      event.preventDefault();
      installPromptRef.current = event as InstallPromptEvent;
      setCanInstall(true);
    };
    const early = (window as unknown as { __installPrompt?: Event })
      .__installPrompt;
    if (early) capturePrompt(early);
    const markInstalled = () => {
      installPromptRef.current = null;
      setCanInstall(false);
      setIsInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", markInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", markInstalled);
    };
  }, []);

  const handleJoined = (
    nextToken: string,
    nextProfile: Profile,
    nextGroupId: string,
  ) => {
    localStorage.setItem(sessionStorageKey, nextToken);
    localStorage.setItem(profileStorageKey, JSON.stringify(nextProfile));
    localStorage.setItem(activeGroupStorageKey, nextGroupId);
    setProfile(nextProfile);
    setActiveGroupId(nextGroupId);
    setToken(nextToken);
  };

  const updateVisualSupport = (enabled: boolean) => {
    localStorage.setItem(
      visualSupportStorageKey,
      enabled ? "enabled" : "disabled",
    );
    visualSupportEnabledRef.current = enabled;
    setVisualSupportEnabled(enabled);
    if (!enabled) setHeaderToolsCollapsed(false);
    setVoiceAutoMode(false);
    setVoiceConfirmationAutoStart(false);
    if (enabled) {
      const text = `視覚サポートを有効にしました。${visualCallGuide}`;
      if (missedCountRef.current > 0) {
        pendingGuideRef.current = text;
        guideReadyRef.current = false;
      } else {
        speakJapanese(text);
      }
    } else if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };

  useEffect(() => {
    if (!isReplyPanelOpen) setIphonePlainVoice(false);
  }, [isReplyPanelOpen]);

  useEffect(() => {
    if (!shouldAnnounceStartupRef.current) return;
    shouldAnnounceStartupRef.current = false;
    if (localStorage.getItem(visualSupportStorageKey) !== "enabled") return;
    const text = visualStartupAnnouncement;
    if (isIphoneDevice()) {
      setIphoneTapGuide(true);
      return;
    }
    if (!token || !profile) {
      const timer = window.setTimeout(() => speakOrRetry(text), 600);
      return () => window.clearTimeout(timer);
    }
    pendingGuideRef.current = text;
    const timer = window.setTimeout(() => {
      if (guideSignalRef.current) return;
      guideReadyRef.current = true;
      flushGuide();
    }, 8000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const stopMics = () => {
      releaseAllMicrophones();
      stopStartupChoiceRef.current();
    };
    const onHide = () => {
      if (document.hidden) stopMics();
    };
    window.addEventListener("pagehide", stopMics);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", stopMics);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);

  useEffect(() => {
    if (!visualSupportEnabled) return;
    const stopOnAction = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".iphone-tap-guide")) return;
      if (!target.closest("button, a, [role='button']")) return;
      endVisualGuidance();
      stopStartupChoiceRef.current();
    };
    const primeMic = (event: Event) => {
      if (isIphoneDevice()) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(".voice-input, .walk-voice-button")
      ) {
        return;
      }
      if (iphoneChatWindowRef.current) {
        startChatListenRef.current();
        return;
      }
      if (isAndroidDevice()) {
        iphoneHeldListenRef.current?.prime();
        return;
      }
      primeDesktopMicrophone();
    };
    document.addEventListener("pointerdown", stopOnAction, true);
    document.addEventListener("pointerdown", primeMic, true);
    return () => {
      document.removeEventListener("pointerdown", stopOnAction, true);
      document.removeEventListener("pointerdown", primeMic, true);
    };
  }, [visualSupportEnabled]);

  const assistedHomeRef = useRef(false);
  assistedHomeRef.current =
    visualSupportEnabled &&
    Boolean(token && profile) &&
    !iphoneTapGuide &&
    !iphoneChatRetap &&
    !showWalking &&
    !showBrain &&
    !showDocuments &&
    !showGroup &&
    !showGroups &&
    !showVoice &&
    !showDirectCall &&
    !dmInCall &&
    !dmIncoming &&
    !isReplyPanelOpen &&
    !showConfirmation &&
    !showLeaveConfirmation &&
    !showRetentionNotice &&
    !showDeleteGroup &&
    !showInstallInstructions &&
    !selectedMedia;

  useEffect(() => {
    if (!visualSupportEnabled) return;
    let pending: Element | null = null;
    let tracking = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    const say = (text: string) => {
      const interrupted = endVisualGuidance();
      if (interrupted) window.setTimeout(() => speakJapanese(text), 100);
      else speakJapanese(text);
    };
    const down = (event: PointerEvent) => {
      if (!assistedHomeRef.current || event.button !== 0) {
        tracking = false;
        return;
      }
      const target = event.target;
      if (!(target instanceof Element) || target.closest(".iphone-tap-guide")) {
        tracking = false;
        return;
      }
      tracking = true;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
    };
    const move = (event: PointerEvent) => {
      if (!tracking) return;
      if (
        Math.abs(event.clientX - startX) > 12 ||
        Math.abs(event.clientY - startY) > 12
      ) {
        moved = true;
      }
    };
    const click = (event: MouseEvent) => {
      const dragged = tracking && moved;
      tracking = false;
      moved = false;
      if (!assistedHomeRef.current) {
        pending = null;
        return;
      }
      if (dragged) return;
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(".chat-app")) return;
      if (
        target.closest(
          ".iphone-tap-guide, .dialog-backdrop, .dm-screen, .assisted-voice, .writing-panel",
        )
      ) {
        return;
      }
      const control = target.closest("button, a, [role='button']");
      if (!control) {
        pending = null;
        say(visualNotButton);
        return;
      }
      if (control.matches(".talk-chat-button, .voice-join-banner__button")) {
        pending = null;
        return;
      }
      if (pending === control) {
        pending = null;
        return;
      }
      pending = control;
      event.preventDefault();
      event.stopPropagation();
      say(visualWrongButton);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("click", click, true);
    };
  }, [visualSupportEnabled]);

  useEffect(() => {
    if (showVoice || dmInCall || dmIncoming) {
      iphoneChatWindowRef.current = false;
      iphoneChatAcceptRef.current = false;
      window.clearTimeout(iphoneWindowTimerRef.current);
      iphoneChatListenRef.current?.stop();
      iphoneChatListenRef.current = null;
      iphoneHeldListenRef.current?.stop();
      iphoneHeldListenRef.current = null;
      setIphoneChatRetap(false);
    }
  }, [showVoice, dmInCall, dmIncoming]);

  useEffect(() => {
    if (!iphoneChatTapReady) return;
    let startX = 0;
    let startY = 0;
    let moved = false;
    const down = (event: PointerEvent) => {
      startX = event.clientX;
      startY = event.clientY;
      moved = false;
    };
    const move = (event: PointerEvent) => {
      if (
        Math.abs(event.clientX - startX) > 12 ||
        Math.abs(event.clientY - startY) > 12
      ) {
        moved = true;
      }
    };
    const up = (event: PointerEvent) => {
      if (moved) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest(".chat-app")) return;
      if (
        target.closest(
          "button, a, input, textarea, select, label, [role='button'], .voice-join-banner, .dm-screen, .dialog-backdrop, .assisted-voice, .writing-panel, .confirm-dialog, .iphone-tap-guide, .voice-input",
        )
      ) {
        return;
      }
      openAssistedVoiceRef.current();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, [iphoneChatTapReady]);

  const startSendListening = (start: () => void) => {
    window.setTimeout(start, isIphoneDevice() ? 400 : 200);
  };

  useEffect(() => {
    if (!showConfirmation || !visualSupportEnabled) return;
    if (iphonePlainVoiceRef.current) {
      let active = true;
      const timer = window.setTimeout(() => {
        if (!active) return;
        useIphoneSpeaker();
        speakJapanese(`送信前の確認です。内容は、${pendingMessage}。送るを押すと送信します。`);
      }, 150);
      return () => {
        active = false;
        window.clearTimeout(timer);
      };
    }
    let active = true;
    setVoiceConfirmationAutoStart(false);
    const timer = window.setTimeout(() => {
      confirmationHeadingRef.current?.focus();
      const voiceReply = voicePanelRef.current;
      speakJapanese(
        voiceReply
          ? `送信前の確認です。内容は、${pendingMessage}。送信する場合は「送信」、直す場合は「修正」、やめる場合は「取り消し」とお話しください。どうぞ。`
          : `送信前の確認です。内容は、${pendingMessage}。送信する場合は「はい、送信」、修正する場合は「修正」、やめる場合は「取り消し」とお話しください。`,
        () => {
          if (
            !visualSupportEnabledRef.current ||
            !active ||
            !voiceAutoModeRef.current ||
            !voicePanelRef.current
          ) {
            return;
          }
          startSendListening(() => {
            if (!active) return;
            setVoiceConfirmationAutoStart(true);
          });
        },
        () => {
          if (active) {
            setVoiceInputStatus("読み上げができませんでした。「声で答える」または画面のボタンをお使いください。");
          }
        },
      );
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [showConfirmation, visualSupportEnabled, pendingMessage]);

  const joinGroupCallByButton = () => {
    if (showVoiceRef.current || dmInCallRef.current || dmIncoming) return;
    const interrupted = stopVisualGuidance();
    setVoiceAutoJoin(true);
    setShowVoice(true);
    const say = () => speakJapanese("グループ通話に参加します。");
    if (interrupted) window.setTimeout(say, 100);
    else say();
  };

  const openDirectCall = () => {
    if (showVoiceRef.current || dmInCallRef.current || dmIncoming) return;
    if (dmCallsLeft === 0) {
      speakJapanese("今日の1対1の電話は、3回まで使いました。また明日おかけください。");
      return;
    }
    if (!profile) return;
    const peers = members.filter((member) => member.name !== profile.name);
    if (peers.length === 0) {
      speakJapanese("電話できる相手はいません。");
      return;
    }
    const interrupted = stopVisualGuidance();
    if (!isIphoneDevice()) dmControlRef.current?.armCallYes();
    setDirectAssistedPick(true);
    setShowDirectCall(true);
    const count =
      dmCallsLeft === null ? "" : `今日はあと${dmCallsLeft}回かけられます。`;
    const onlyOne = peers.length === 1;
    const personLine = onlyOne
      ? `最後の${peers[0].name}さんです。`
      : `${peers[0].name}さんです。`;
    const howToCall = isIphoneDevice()
      ? onlyOne
        ? "右を押すと呼び出します。左を押すとやめます。"
        : "右を押すと呼び出します。左を押すと次の人です。"
      : isAndroidDevice() && onlyOne
        ? "やめる、と言うと最初の画面に戻ります。はい、または、かける、と言うと呼び出します。"
        : onlyOne
          ? "次へ、と言うと次の案内です。はい、または、かける、と言うと呼び出します。終わる、と言うと終わります。"
          : "次へ、と言うと次の人へ進みます。はい、または、かける、と言うと呼び出します。終わる、と言うと終わります。";
    const say = () =>
      speakJapanese(
        `1対1の電話です。1回は3分まで、1日3回までです。${count}${howToCall}${personLine}`,
        () => {
          dmControlRef.current?.releaseCallYes();
        },
      );
    if (interrupted) window.setTimeout(say, 100);
    else say();
  };

  const prepareMessage = (message: string) => {
    if (!message.trim()) return;
    setPendingMessage(message.trim());
    setShowConfirmation(true);
  };

  const selectSuggestion = (suggestion: string) => {
    trackEvent("suggestion_selected");
    prepareMessage(suggestion);
  };

  const cancelConfirmation = () => {
    trackEvent("confirmation_cancelled");
    setVoiceConfirmationAutoStart(false);
    setVoiceAutoMode(false);
    setVoiceCancelSignal((signal) => signal + 1);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setShowConfirmation(false);
  };

  const appPageUrl = () => {
    const base = import.meta.env.BASE_URL || "/";
    return new URL(
      base.endsWith("/") ? base : `${base}/`,
      window.location.origin,
    ).href.replace(/\/$/, "");
  };

  const inviteShareText = inviteCode
    ? `茶話会「${groupName}」へのお誘いです。\n次のURLを開いてください。\n${appPageUrl()}\n\nグループ名：${groupName}\n招待コード：${inviteCode}\n\n「初めて参加する」を押して、招待コードを入力してください。`
    : "";

  const copyInviteCode = async () => {
    await navigator.clipboard.writeText(inviteCode);
    setSentNotice(true);
    window.setTimeout(() => setSentNotice(false), 2200);
  };

  const shareInviteFromGroup = async () => {
    if (!inviteShareText) return;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `茶話会「${groupName}」へのお誘い`,
          text: inviteShareText,
        });
        setInviteShareNote("");
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
      }
    }
    try {
      await navigator.clipboard.writeText(inviteShareText);
      setInviteShareNote(
        "この端末では共有画面を開けないため、案内文をコピーしました。メッセージに貼り付けて送れます。",
      );
    } catch {
      setInviteShareNote(
        "送れませんでした。下の案内文を長押ししてコピーしてください。",
      );
    }
  };

  const rotateInviteCode = async () => {
    if (
      !window.confirm(
        "招待コードを作り直しますか？ 今までのコードでは参加できなくなります。",
      )
    ) {
      return;
    }
    setIsRotatingCode(true);
    try {
      const response = await fetch(`${apiRoot}/group/invite-code`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setInviteCode(result.inviteCode);
      setGroupError("");
    } catch {
      setGroupError("招待コードを作り直せませんでした。");
    } finally {
      setIsRotatingCode(false);
    }
  };

  const saveGroupName = async () => {
    const nextName = groupNameDraft.trim();
    if (!nextName || nextName === groupName) return;
    setIsSavingGroupName(true);
    try {
      const response = await fetch(`${apiRoot}/group/name`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ name: nextName }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setGroupName(result.name);
      setGroupNameDraft(result.name);
      if (result.message) {
        setMessages((current) => [...current, result.message]);
      }
      setGroupError("");
    } catch (reason) {
      setGroupError(
        reason instanceof Error
          ? reason.message
          : "グループ名を変更できませんでした。",
      );
    } finally {
      setIsSavingGroupName(false);
    }
  };

  const uploadImage = async (
    endpoint: "/profile/image" | "/group/image",
    file: File,
    groupId = activeGroupId,
  ) => {
    const prepared = await compressImage(file);
    if (prepared.size > 2 * 1024 * 1024) {
      throw new Error("画像は2MB以下にしてください。");
    }
    const formData = new FormData();
    formData.append("file", prepared, prepared.name);
    const response = await fetch(`${apiRoot}${endpoint}`, {
      method: "POST",
      headers: mediaHeaders(token, groupId),
      body: formData,
    });
    const result = await response.json();
    if (!response.ok || !result.imageUrl) {
      throw new Error(result.error ?? "画像を保存できませんでした。");
    }
    return result.imageUrl as string;
  };

  const changeProfileImage = async (file: File) => {
    if (!profile) return
    setIsSavingProfileImage(true);
    setGroupError("");
    try {
      const imageUrl = await uploadImage("/profile/image", file);
      const nextProfile = { ...profile, imageUrl };
      setProfile(nextProfile);
      localStorage.setItem(profileStorageKey, JSON.stringify(nextProfile));
      await loadGroup();
    } catch (reason) {
      setGroupError(
        reason instanceof Error ? reason.message : "参加者画像を変更できませんでした。",
      );
    } finally {
      setIsSavingProfileImage(false);
    }
  };

  const deleteProfileImage = async () => {
    if (!profile) return
    setIsSavingProfileImage(true);
    setGroupError("");
    try {
      const response = await fetch(`${apiRoot}/profile/image/delete`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      const nextProfile = { ...profile, imageUrl: undefined };
      setProfile(nextProfile);
      localStorage.setItem(profileStorageKey, JSON.stringify(nextProfile));
      await loadGroup();
    } catch (reason) {
      setGroupError(
        reason instanceof Error ? reason.message : "参加者画像を削除できませんでした。",
      );
    } finally {
      setIsSavingProfileImage(false);
    }
  };

  const changeGroupImage = async (file: File) => {
    setIsSavingGroupImage(true);
    setGroupError("");
    try {
      const imageUrl = await uploadImage("/group/image", file);
      setGroupImageUrl(imageUrl);
      await loadGroups();
    } catch (reason) {
      setGroupError(
        reason instanceof Error ? reason.message : "茶話会画像を変更できませんでした。",
      );
    } finally {
      setIsSavingGroupImage(false);
    }
  };

  const deleteGroupImage = async () => {
    setIsSavingGroupImage(true);
    setGroupError("");
    try {
      const response = await fetch(`${apiRoot}/group/image/delete`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setGroupImageUrl("");
      await loadGroups();
    } catch (reason) {
      setGroupError(
        reason instanceof Error ? reason.message : "茶話会画像を削除できませんでした。",
      );
    } finally {
      setIsSavingGroupImage(false);
    }
  };

  const changeMemberRole = async (member: Member) => {
    setMemberActionName(member.name);
    setGroupError("");
    try {
      const response = await fetch(`${apiRoot}/group/members/role`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({
          name: member.name,
          isAdmin: !member.isAdmin,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await loadGroup();
      if (result.message) {
        setMessages((current) => [...current, result.message]);
      }
    } catch (reason) {
      setGroupError(
        reason instanceof Error ? reason.message : "権限を変更できませんでした。",
      );
    } finally {
      setMemberActionName("");
    }
  };

  const removeMember = async (member: Member) => {
    if (!window.confirm(`${member.name}さんをグループから外しますか？`)) {
      return;
    }
    setMemberActionName(member.name);
    setGroupError("");
    try {
      const response = await fetch(`${apiRoot}/group/members/remove`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ name: member.name }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (result.removed !== true) {
        throw new Error("参加者を外せませんでした。");
      }
      setMembers((current) =>
        current.filter((item) => item.name !== member.name),
      );
      await loadGroups();
    } catch (reason) {
      setGroupError(
        reason instanceof Error
          ? reason.message
          : "参加者を外せませんでした。",
      );
    } finally {
      setMemberActionName("");
    }
  };

  const deleteGroup = async () => {
    if (!isAdmin || !canDeleteGroup) {
      setShowDeleteGroup(false);
      setGroupError("グループの削除は管理者だけが行えます。");
      return;
    }
    setIsDeletingGroup(true);
    setGroupError("");
    try {
      const response = await fetch(`${apiRoot}/group/delete`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);

      setShowDeleteGroup(false);
      setShowGroup(false);
      setMessages([]);
      setMembers([]);
      const nextGroup = result.remainingGroups?.[0] as
        | GroupSummary
        | undefined;
      if (nextGroup) {
        setGroups(result.remainingGroups);
        switchGroup(nextGroup.id);
      } else {
        localStorage.removeItem(activeGroupStorageKey);
        setActiveGroupId("");
        setGroups([]);
        setGroupName("茶話会を選択");
        setShowGroups(true);
      }
    } catch (reason) {
      setShowDeleteGroup(false);
      setGroupError(
        reason instanceof Error
          ? reason.message
          : "グループを削除できませんでした。",
      );
    } finally {
      setIsDeletingGroup(false);
    }
  };

  const registerPushSubscription = async (
    options: {
      preview?: boolean;
      quiet?: boolean;
      badge?: boolean;
    } = {},
  ) => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      throw new Error("この端末はバックグラウンド通知に対応していません。");
    }
    let registration = await navigator.serviceWorker.getRegistration(
      import.meta.env.BASE_URL,
    );
    if (!registration) {
      registration = await navigator.serviceWorker.register(
        `${import.meta.env.BASE_URL}sw.js`,
        { scope: import.meta.env.BASE_URL },
      );
    }
    registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) =>
        window.setTimeout(
          () =>
            reject(
              new Error(
                "通知の準備に時間がかかっています。画面を再読み込みして、もう一度お試しください。",
              ),
            ),
          8000,
        ),
      ),
    ]);
    const keyResponse = await fetch(`${apiRoot}/push/public-key`, {
      headers: apiHeaders(token, activeGroupId),
      cache: "no-store",
    });
    const keyResult = await keyResponse.json().catch(() => ({}));
    if (!keyResponse.ok || !keyResult.publicKey) {
      throw new Error(
        keyResult.error ?? "通知サーバーを準備できませんでした。",
      );
    }
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyResult.publicKey),
      });
    }
    const response = await fetch(`${apiRoot}/push/subscribe`, {
      method: "POST",
      headers: apiHeaders(token, activeGroupId),
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        preview: options.preview ?? notificationPreview,
        quietHours: options.quiet ?? quietHours,
        appBadge: options.badge ?? appBadgeEnabled,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(result.error ?? "通知端末を登録できませんでした。");
    }
  };

  const enableNotifications = async () => {
    if (isNotificationBusy) return;
    setIsNotificationBusy(true);
    setNotificationMessage("通知を設定しています…");
    try {
    const isIos = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      ("standalone" in navigator &&
        (navigator as Navigator & { standalone?: boolean }).standalone ===
          true);
    if (isIos && !isStandalone) {
      setNotificationMessage(
        "iPhoneでは、先に共有メニューから「ホーム画面に追加」し、追加したアプリを開いて通知を有効にしてください。",
      );
      return;
    }
    if (!("Notification" in window)) {
      setNotificationMessage("このブラウザは通知に対応していません。");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setNotificationsEnabled(false);
      localStorage.setItem(notificationStorageKey, "disabled");
      setNotificationMessage(
        "ブラウザの設定で通知が許可されていません。",
      );
      return;
    }
    try {
      await registerPushSubscription();
      setNotificationsEnabled(true);
      localStorage.setItem(notificationStorageKey, "enabled");
      setNotificationMessage(
        "バックグラウンド通知を有効にしました。アプリを閉じているときも通知を受け取れます。",
      );
      trackEvent("notifications_enabled");
    } catch (reason) {
      setNotificationsEnabled(false);
      localStorage.setItem(notificationStorageKey, "disabled");
      setNotificationMessage(
        reason instanceof Error
          ? reason.message
          : "通知を有効にできませんでした。",
      );
    }
    } finally {
      setIsNotificationBusy(false);
    }
  };

  const disableNotifications = async () => {
    if (isNotificationBusy) return;
    setIsNotificationBusy(true);
    setNotificationMessage("通知を停止しています…");
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await fetch(`${apiRoot}/push/unsubscribe`, {
          method: "POST",
          headers: apiHeaders(token, activeGroupId),
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
    } catch {
      // Local notification state is still disabled if cleanup is unavailable.
    } finally {
      setIsNotificationBusy(false);
    }
    setNotificationsEnabled(false);
    localStorage.setItem(notificationStorageKey, "disabled");
    setNotificationMessage("新着通知を停止しました。");
  };

  const testNotification = async () => {
    if (isNotificationBusy) return;
    setIsNotificationBusy(true);
    setNotificationMessage("テスト通知を準備しています…");
    try {
    if (!("Notification" in window)) {
      setNotificationMessage("このブラウザは通知に対応していません。");
      return;
    }
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
    if (permission !== "granted") {
      setNotificationMessage(
        "通知が許可されていません。ブラウザの設定をご確認ください。",
      );
      return;
    }
    let endpoint = "";
    try {
      await registerPushSubscription();
      const registration = await navigator.serviceWorker.ready;
      endpoint =
        (await registration.pushManager.getSubscription())?.endpoint ?? "";
    } catch (reason) {
      setNotificationMessage(
        reason instanceof Error
          ? reason.message
          : "バックグラウンド通知を準備できませんでした。",
      );
      return;
    }
    if (!endpoint) {
      setNotificationMessage(
        "この端末のバックグラウンド通知が登録されていません。",
      );
      return;
    }
    const response = await fetch(`${apiRoot}/push/test`, {
      method: "POST",
      headers: apiHeaders(token, activeGroupId),
      body: JSON.stringify({ endpoint }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      setNotificationMessage(
        typeof result.error === "string"
          ? result.error
          : "テスト通知を送れませんでした。",
      );
      return;
    }
    setNotificationsEnabled(true);
    localStorage.setItem(notificationStorageKey, "enabled");
    setNotificationMessage(
      "テストを送りました。画面を閉じて、通知とアイコンの数字を確認してください。",
    );
    } catch (reason) {
      setNotificationMessage(
        reason instanceof Error
          ? reason.message
          : "テスト通知を送れませんでした。",
      );
    } finally {
      setIsNotificationBusy(false);
    }
  };

  const updateNotificationPreview = (enabled: boolean) => {
    setNotificationPreview(enabled);
    localStorage.setItem(
      notificationPreviewStorageKey,
      enabled ? "visible" : "hidden",
    );
    if (notificationsEnabled) {
      void registerPushSubscription({ preview: enabled }).catch(() => undefined);
    }
  };

  const updateSystemNotifications = (enabled: boolean) => {
    setNotifySystemMessages(enabled);
    localStorage.setItem(
      notificationSystemStorageKey,
      enabled ? "enabled" : "disabled",
    );
  };

  const updateQuietHours = (enabled: boolean) => {
    setQuietHours(enabled);
    localStorage.setItem(
      quietHoursStorageKey,
      enabled ? "enabled" : "disabled",
    );
    if (notificationsEnabled) {
      void registerPushSubscription({ quiet: enabled }).catch(() => undefined);
    }
  };

  const updateAppBadge = (enabled: boolean) => {
    setAppBadgeEnabled(enabled);
    localStorage.setItem(
      appBadgeStorageKey,
      enabled ? "enabled" : "disabled",
    );
    if (notificationsEnabled) {
      void registerPushSubscription({ badge: enabled }).catch(() => undefined);
    }
  };

  const installApp = async () => {
    const prompt = installPromptRef.current;
    if (prompt) {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") {
        installPromptRef.current = null;
        setCanInstall(false);
      }
      return;
    }
    setShowInstallInstructions(true);
  };

  const showUnreadMessages = () => {
    void markActiveGroupRead();
    window.requestAnimationFrame(() => {
      messageEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "end",
      });
    });
  };

  const jumpToLatest = () => {
    messageEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  };

  const clearSelectedMedia = () => {
    if (selectedMedia) URL.revokeObjectURL(selectedMedia.previewUrl);
    setSelectedMedia(null);
    setMediaError("");
    if (mediaInputRef.current) mediaInputRef.current.value = "";
  };

  const selectMediaFile = async (file: File | undefined) => {
    if (!file) return;
    setLoadError("");
    setMediaError("");
    try {
      const isImage = file.type.startsWith("image/");
      const isMp4 = file.type === "video/mp4" || /\.mp4$/i.test(file.name);
      const isVideo = isMp4 || file.type === "video/webm";
      if (!isImage && !isVideo) {
        throw new Error("送信できるのは画像、MP4、WebMです。");
      }
      const prepared = isImage
        ? await compressImage(file)
        : isMp4 && file.type !== "video/mp4"
          ? new File([file], file.name, {
              type: "video/mp4",
              lastModified: file.lastModified,
            })
          : file;
      const limit = isImage ? 2 * 1024 * 1024 : MAX_MEDIA_VIDEO_SIZE;
      if (prepared.size > limit) {
        throw new Error(
          isImage
            ? "画像を2MB以下に縮小できませんでした。"
            : "動画は50MB以下を選んでください。",
        );
      }
      if (!isImage) {
        const previewUrl = URL.createObjectURL(prepared);
        const duration = await new Promise<number>((resolve, reject) => {
          const video = document.createElement("video");
          video.preload = "metadata";
          video.onloadedmetadata = () => {
            URL.revokeObjectURL(previewUrl);
            resolve(video.duration);
          };
          video.onerror = () => {
            URL.revokeObjectURL(previewUrl);
            reject(
              new Error(
                "動画の長さを確認できません。MP4またはWebMを選んでください。",
              ),
            );
          };
          video.src = previewUrl;
        });
        if (!Number.isFinite(duration)) {
          throw new Error(
            "動画の長さを確認できません。MP4またはWebMを選んでください。",
          );
        }
        if (duration > MAX_MEDIA_VIDEO_DURATION_SECONDS) {
          throw new Error("動画は60秒以下を選んでください。");
        }
      }
      clearSelectedMedia();
      setSelectedMedia({
        file: prepared,
        previewUrl: URL.createObjectURL(prepared),
        kind: isImage ? "image" : "video",
      });
    } catch (reason) {
      setMediaError(
        reason instanceof Error ? reason.message : "ファイルを準備できません。",
      );
    }
  };

  const sendMedia = async () => {
    if (!selectedMedia) return;
    setIsSendingMedia(true);
    setMediaError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120000);
    try {
      const formData = new FormData();
      formData.append("file", selectedMedia.file, selectedMedia.file.name);
      const response = await fetch(`${apiRoot}/messages/media`, {
        method: "POST",
        headers: mediaHeaders(token, activeGroupId),
        body: formData,
        signal: controller.signal,
      });
      const responseText = await response.text();
      let result: { error?: string; message?: ChatMessage } = {};
      try {
        result = responseText ? JSON.parse(responseText) : {};
      } catch {
        // Gateways may return plain text for size and temporary server errors.
      }
      if (!response.ok || !result.message) {
        const message =
          result.error ??
          (response.status === 413
            ? "動画の容量が大きすぎます。50MB以下のMP4またはWebMを選んでください。"
            : response.status === 415
              ? "この動画形式は送信できません。MP4またはWebMを選んでください。"
              : response.status === 401
                ? "参加情報の有効期限が切れました。もう一度参加してください。"
                : `動画を送信できませんでした（エラー ${response.status}）。`);
        throw new Error(message);
      }
      const uploadedMessage = result.message;
      setMessages((current) => [...current, uploadedMessage]);
      trackEvent("media_sent");
      clearSelectedMedia();
      setIsReplyPanelOpen(false);
      setSentNotice(true);
      window.setTimeout(() => setSentNotice(false), 2200);
    } catch (reason) {
      setMediaError(
        reason instanceof DOMException && reason.name === "AbortError"
          ? "送信に時間がかかりすぎています。通信状況を確認して、もう一度お試しください。"
          : reason instanceof Error
            ? reason.message
            : "ファイルを送信できませんでした。",
      );
    } finally {
      window.clearTimeout(timeout);
      setIsSendingMedia(false);
    }
  };

  const speakMessage = (text: string) => {
    if (!("speechSynthesis" in window)) {
      setLoadError("このブラウザは読み上げに対応していません。");
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ja-JP";
    utterance.rate = 0.88;
    window.speechSynthesis.speak(utterance);
    trackEvent("read_aloud");
  };

  const speakDraft = (text: string, onEnd?: () => void) => {
    if (!text.trim() || !("speechSynthesis" in window)) {
      onEnd?.();
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ja-JP";
    utterance.rate = 0.88;
    utterance.onend = () => {
      setIsSpeakingDraft(false);
      onEnd?.();
    };
    utterance.onerror = (event) => {
      setIsSpeakingDraft(false);
      if (event.error !== "interrupted" && event.error !== "canceled") {
        setLoadError("読み上げができませんでした。内容を確認し、もう一度マイクを押してください。");
      }
    };
    setIsSpeakingDraft(true);
    window.speechSynthesis.speak(utterance);
  };

  const stopSpeakingDraft = () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    setIsSpeakingDraft(false);
  };

  const readDraftAloud = () => {
    if (isSpeakingDraft) {
      stopSpeakingDraft();
      return;
    }
    if (!("speechSynthesis" in window)) {
      setLoadError("このブラウザは読み上げに対応していません。");
      return;
    }
    trackEvent("draft_read_aloud");
    speakDraft(draft);
  };

  const selectReplyMode = (mode: ReplyMode) => {
    if (isReplyPanelOpen && replyMode === mode) {
      setIsReplyPanelOpen(false);
      setVoiceAutoMode(false);
      setVoiceConfirmationAutoStart(false);
      return;
    }
    const assistedVoice = mode === "voice" && visualSupportEnabledRef.current;
    if (assistedVoice && (showVoiceRef.current || dmInCallRef.current || dmIncoming)) {
      setVoiceAutoMode(false);
      setVoiceConfirmationAutoStart(false);
      setReplyModeState(mode);
      localStorage.setItem(replyModeStorageKey, mode);
      trackEvent(`reply_mode_${mode}`);
      setIsReplyPanelOpen(true);
      speakJapanese("通話中は、話して入力を使えません。");
      return;
    }
    if (assistedVoice) {
      flushSync(() => {
        setVoiceAutoMode(true);
        setVoiceConfirmationAutoStart(false);
        setReplyModeState(mode);
        setIsReplyPanelOpen(true);
      });
      localStorage.setItem(replyModeStorageKey, mode);
      trackEvent(`reply_mode_${mode}`);
      assistedVoiceStartRef.current?.();
      return;
    }
    setVoiceAutoMode(false);
    setVoiceConfirmationAutoStart(false);
    setReplyModeState(mode);
    localStorage.setItem(replyModeStorageKey, mode);
    trackEvent(`reply_mode_${mode}`);
    setIsReplyPanelOpen(true);
  };

  openAssistedVoiceRef.current = () => {
    if (!visualSupportEnabledRef.current) return;
    if (!token || !profile || showWalking) return;
    if (showVoiceRef.current || dmInCallRef.current || dmIncomingRef.current) {
      return;
    }
    if (showConfirmation || showGroup || showDirectCall || showDocuments || showBrain) {
      return;
    }
    if (isReplyPanelOpen && replyMode === "voice") return;
    iphoneChatWindowRef.current = false;
    iphoneChatAcceptRef.current = false;
    window.clearTimeout(iphoneWindowTimerRef.current);
    iphoneChatListenRef.current?.stop();
    iphoneChatListenRef.current = null;
    iphoneHeldListenRef.current?.stop();
    iphoneHeldListenRef.current = null;
    setIphoneChatRetap(false);
    selectReplyMode("voice");
  };

  const armIphoneChatStart = () => {
    if (isIphoneDevice()) return;
    if (iphoneChatArmedRef.current) return;
    if (!visualSupportEnabledRef.current) return;
    if (!token || !profile || showWalking) return;
    iphoneChatArmedRef.current = true;
    iphoneChatMatchedRef.current = false;
    startupDoneRef.current = false;
    startupActiveRef.current = true;
    startupRetryRef.current = false;
    if (isDesktopDevice()) primeDesktopMicrophone();
    if (isAndroidDevice()) iphoneHeldListenRef.current?.prime();
    const started = Date.now();
    let idleSince = 0;
    let sawSpeech = false;
    const clearWindowTimer = () => {
      window.clearTimeout(iphoneWindowTimerRef.current);
      iphoneWindowTimerRef.current = 0;
    };
    const stopQuiet = () => {
      if (startupDoneRef.current) return;
      startupDoneRef.current = true;
      startupActiveRef.current = false;
      startupRetryRef.current = false;
      iphoneChatMatchedRef.current = true;
      iphoneChatWindowRef.current = false;
      iphoneChatAcceptRef.current = false;
      clearWindowTimer();
      iphoneChatListenRef.current?.stop();
      iphoneChatListenRef.current = null;
      iphoneHeldListenRef.current?.stop();
      iphoneHeldListenRef.current = null;
      setIphoneChatRetap(false);
      setIphoneChatTapReady(false);
    };
    stopStartupChoiceRef.current = stopQuiet;
    finishChatWindowRef.current = stopQuiet;
    const promptIphoneRetap = () => {
      if (
        iphoneRetapShownRef.current ||
        startupDoneRef.current ||
        !startupActiveRef.current ||
        !iphoneChatWindowRef.current
      ) {
        return;
      }
      iphoneRetapShownRef.current = true;
      iphoneChatAcceptRef.current = false;
      clearWindowTimer();
      setIphoneChatRetap(true);
      speakJapanese(visualIphoneRetapCue);
    };
    showIphoneRetapRef.current = promptIphoneRetap;
    const ensureCommand = () => {
      if (iphoneHeldListenRef.current) return;
      iphoneListenFromRetapRef.current = false;
      iphoneHeldListenRef.current = listenLikeChatInput({
        accept: (text) => startupChoice(text) !== null,
        onMatch: (text) => startupHeardRef.current(text ?? ""),
        onUnrecognized: () => startupMissRef.current(),
        onFailed: () => startupFailRef.current(),
      });
      iphoneHeldListenRef.current.prime();
    };
    const beginCommand = () => {
      if (
        startupDoneRef.current ||
        !startupActiveRef.current ||
        !iphoneChatWindowRef.current ||
        showVoiceRef.current ||
        dmInCallRef.current ||
        dmIncomingRef.current
      ) {
        return;
      }
      ensureCommand();
      iphoneHeldListenRef.current?.arm();
    };
    startChatListenRef.current = () => {
      if (isIphoneDevice()) return;
      if (
        startupDoneRef.current ||
        !startupActiveRef.current ||
        !iphoneChatWindowRef.current
      ) {
        return;
      }
      if (speechPlaying || speechQueue.length > 0) return;
      ensureCommand();
      iphoneHeldListenRef.current?.listenNow();
    };
    if (isAndroidDevice()) ensureCommand();
    const openWindow = () => {
      if (startupDoneRef.current || iphoneChatWindowRef.current) return;
      if (showVoiceRef.current || dmInCallRef.current || dmIncomingRef.current) {
        return;
      }
      iphoneChatWindowRef.current = true;
      ensureCommand();
      iphoneHeldListenRef.current?.prime();
      beginCommand();
    };
    const wait = () => {
      if (
        !iphoneChatArmedRef.current ||
        startupDoneRef.current ||
        iphoneChatWindowRef.current
      ) {
        return;
      }
      const busy = guideSpeechBusy();
      if (busy) {
        sawSpeech = true;
        idleSince = 0;
        window.setTimeout(wait, 200);
        return;
      }
      if (!sawSpeech) {
        if (Date.now() - started < 1500) {
          window.setTimeout(wait, 200);
          return;
        }
        openWindow();
        return;
      }
      if (!idleSince) idleSince = Date.now();
      if (Date.now() - idleSince < 1000) {
        window.setTimeout(wait, 200);
        return;
      }
      openWindow();
    };
    wait();
  };
  armChatStartRef.current = armIphoneChatStart;

  const openIphoneTalk = () => {
    setHeaderToolsCollapsed(true);
    setIphonePlainVoice(true);
    setVoiceAutoMode(false);
    setVoiceConfirmationAutoStart(false);
    setReplyModeState("voice");
    localStorage.setItem(replyModeStorageKey, "voice");
    trackEvent("reply_mode_voice");
    setIsReplyPanelOpen(true);
  };

  const startTalkChat = () => {
    if (isIphoneDevice()) {
      stopStartupChoiceRef.current();
      openIphoneTalk();
      return;
    }
    selectReplyMode("voice");
  };

  startupHeardRef.current = (text) => {
    if (isIphoneDevice()) return;
    if (!startupActiveRef.current || startupDoneRef.current) return;
    const choice = startupChoice(text);
    if (!choice) return;
    stopStartupChoiceRef.current();
    if (!visualSupportEnabledRef.current) return;
    if (choice === "close") {
      speakJapanese(`${visualReturnHome}${visualCloseHint}`);
      return;
    }
    if (choice === "group") {
      joinGroupCallByButton();
      return;
    }
    if (choice === "phone") {
      openDirectCall();
      return;
    }
    openAssistedVoiceRef.current();
  };
  startupMissRef.current = () => {
    if (
      !startupActiveRef.current ||
      startupDoneRef.current ||
      startupRetryRef.current
    ) {
      return;
    }
    startupRetryRef.current = true;
    let began = false;
    const again = () => {
      if (began) return;
      began = true;
      startupRetryRef.current = false;
      if (!startupActiveRef.current || startupDoneRef.current) return;
      if (showVoiceRef.current || dmInCallRef.current || dmIncomingRef.current) {
        return;
      }
      iphoneHeldListenRef.current?.arm();
    };
    if (!speakJapanese(visualRetryChoice, again, again)) again();
    window.setTimeout(again, 8000);
  };
  startupFailRef.current = () => {
    if (!startupActiveRef.current || startupDoneRef.current) return;
    if (!iphoneChatWindowRef.current) return;
    if (isIphoneDevice()) showIphoneRetapRef.current();
  };

  const persistMessage = async (message: ChatMessage) => {
    try {
      const response = await fetch(`${apiRoot}/messages`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ text: message.text }),
      });
      const result = await response.json();
      if (response.status === 401) {
        leaveSession();
        return;
      }
      if (!response.ok) throw new Error(result.error ?? "送信できませんでした。");
      setMessages((current) => [...current, result.message]);
      setPendingSend(null);
      trackEvent("message_sent");
      setSentNotice(true);
      window.setTimeout(() => setSentNotice(false), 2200);
      if (visualSupportEnabledRef.current) {
        speakJapanese("送信しました。次に送信する場合は一番下を押してください。");
      }
    } catch (reason) {
      setPendingSend(null);
      setLoadError(
        reason instanceof Error ? reason.message : "返事を送信できませんでした。",
      );
      if (!visualSupportEnabledRef.current) return;
      speakJapanese("エラーになりました。");
      if (showVoiceRef.current || dmInCallRef.current || dmIncomingRef.current) return;
      assistedShortCueRef.current = false;
      flushSync(() => {
        setVoiceAutoMode(true);
        setVoiceConfirmationAutoStart(false);
        setShowConfirmation(false);
        setReplyModeState("voice");
        setIsReplyPanelOpen(true);
      });
      localStorage.setItem(replyModeStorageKey, "voice");
      assistedVoiceStartRef.current?.();
    }
  };

  const sendMessage = (text?: string) => {
    const message = (typeof text === "string" ? text : pendingMessage).trim();
    if (pendingSend || !profile || !message) return false;
    setIsSending(true);
    const optimisticMessage: ChatMessage = {
      id: `pending-${Date.now()}`,
      sender: profile.name,
      text: message,
      createdAt: new Date().toISOString(),
      avatar: "mint",
      pending: true,
    };
    setPendingSend(optimisticMessage);
    setPendingMessage("");
    setDraft("");
    setVoiceConfirmationAutoStart(false);
    setVoiceAutoMode(false);
    stopSpeakingDraft();
    setIsReplyPanelOpen(false);
    setShowConfirmation(false);
    setIsSending(false);
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      void persistMessage(optimisticMessage);
    }, 5000);
    return true;
  };

  const undoSend = () => {
    if (pendingTimerRef.current) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    setPendingSend(null);
    setSentNotice(false);
    trackEvent("send_undone");
  };

  const handleVoiceReply = (text: string) => {
    const command = text
      .normalize("NFKC")
      .replace(/[\s。、．.!！?？]/g, "");

    if (iphonePlainVoiceRef.current) {
      const next = `${draft ? `${draft}\n` : ""}${text}`.slice(0, 500);
      setDraft(next);
      setVoiceConfirmationAutoStart(false);
      useIphoneSpeaker();
      speakDraft(next);
      return;
    }

    if (visualSupportEnabledRef.current && showConfirmation) {
      setVoiceConfirmationAutoStart(false);
      if (
        ["はい送信", "はい送って"].includes(command) ||
        (isSpokenSend(text) && voicePanelRef.current)
      ) {
        if (sendMessage()) {
          speakJapanese("送信を予約しました。5秒後に送信します。");
        } else {
          speakJapanese("まだ送信できません。画面をご確認ください。");
        }
      } else if (["修正", "訂正", "直す"].includes(command)) {
        if (!voicePanelRef.current) {
          setShowConfirmation(false);
          setPendingMessage("");
          setDraft("");
          speakJapanese(visualCorrectCue, () => {
            if (voiceAutoMode) setVoiceConfirmationAutoStart(true);
          });
          return;
        }
        setVoiceConfirmationAutoStart(false);
        setShowConfirmation(false);
        setPendingMessage("");
        setDraft("");
        assistedShortCueRef.current = true;
        setAssistedVoiceRestart((value) => value + 1);
      } else if (["取り消し", "取消", "キャンセル"].includes(command)) {
        cancelConfirmation();
        setDraft("");
        setPendingMessage("");
        setVoiceAutoMode(false);
        skipHomeReturnSpeechRef.current = true;
        setIsReplyPanelOpen(false);
        window.setTimeout(() => {
          speakJapanese("返信を取り消しました。", () => {
            speakJapanese(visualReturnHome);
          });
        }, 100);
      } else if (
        voicePanelRef.current &&
        /送信|そうしん/.test(command) &&
        /修正|取り消し|取消/.test(command)
      ) {
        if (voiceAutoMode) {
          startSendListening(() => setVoiceConfirmationAutoStart(true));
        }
      } else {
        speakJapanese(
          voicePanelRef.current
            ? "送信する場合は「送信」、直す場合は「修正」、やめる場合は「取り消し」とお話しください。どうぞ。"
            : "送信する場合は「はい、送信」、直す場合は「修正」、やめる場合は「取り消し」とお話しください。どうぞ。",
          () => {
            if (!voiceAutoMode) return;
            startSendListening(() => setVoiceConfirmationAutoStart(true));
          },
        );
      }
      return;
    }

    if (
      visualSupportEnabledRef.current &&
      voicePanelRef.current &&
      !showConfirmation
    ) {
      const sendContent = spokenSendContent(text);
      if (sendContent !== null) {
        const message = sendContent || draft.trim();
        setVoiceConfirmationAutoStart(false);
        if (message && sendMessage(message)) {
          speakJapanese("送信を予約しました。5秒後に送信します。");
        } else {
          speakJapanese("送信する文章がありません。先に返事を話してください。", () => {
            if (voiceAutoMode) setVoiceConfirmationAutoStart(true);
          });
        }
        return;
      }
      const source = text
        .replace(/返事を話してください。?/g, "")
        .replace(/終わったら、終わり、と言ってください。?/g, "")
        .replace(/マイクの準備ができました。[^。]*。?/g, "")
        .trim();
      if (!source) return;
      const finished = finishedReply(source);
      const body = finished.body
        .replace(/^(どうぞ。?)+/g, "")
        .replace(/(どうぞ。?)+$/g, "")
        .trim();
      if (finished.done && !("send" in finished && finished.send)) {
        const message = [draft.trim(), body].filter(Boolean).join("\n").slice(0, 500);
        if (!message) return;
        setDraft(message);
        setVoiceConfirmationAutoStart(false);
        prepareMessage(message);
        return;
      }
      if (body) {
        setDraft([draft.trim(), body].filter(Boolean).join("\n").slice(0, 500));
      }
      return;
    }

    if (visualSupportEnabledRef.current && spokenSendContent(text) !== null) {
      const message = spokenSendContent(text) || draft.trim();
      setVoiceConfirmationAutoStart(false);
      if (message && sendMessage(message)) {
        speakJapanese("送信を予約しました。5秒後に送信します。");
      } else {
        speakJapanese("送信する文章がありません。先に返事を話してください。", () => {
          if (voiceAutoMode) setVoiceConfirmationAutoStart(true);
        });
      }
      return;
    }

    if (
      visualSupportEnabledRef.current &&
      ["取り消し", "取消", "キャンセル"].includes(command)
    ) {
      setVoiceConfirmationAutoStart(false);
      setDraft("");
      speakJapanese("返信内容を取り消しました。", () => {
        if (voiceAutoMode) setVoiceConfirmationAutoStart(true);
      });
      return;
    }

    const next = `${draft ? `${draft}\n` : ""}${text}`.slice(0, 500);
    setDraft(next);
    setVoiceConfirmationAutoStart(false);
    speakDraft(next, () => {
      if (visualSupportEnabledRef.current && voiceAutoMode) {
        setVoiceConfirmationAutoStart(true);
      }
    });
  };

  const setTextSize = (size: "small" | "normal" | "large") => {
    setTextSizeState(size);
    localStorage.setItem(textSizeStorageKey, size);
    trackEvent(`text_${size}`);
  };

  const setAnalyticsPreference = (enabled: boolean) => {
    setAnalyticsEnabled(enabled);
    localStorage.setItem(analyticsStorageKey, enabled ? "enabled" : "disabled");
  };

  const setTheme = (theme: ThemeColor) => {
    setThemeColor(theme);
    localStorage.setItem(themeStorageKey, theme);
  };

  const switchGroup = (groupId: string) => {
    localStorage.setItem(activeGroupStorageKey, groupId);
    setActiveGroupId(groupId);
    setShowGroups(false);
    setShowGroup(false);
  };

  const createGroup = async () => {
    if (!newGroupName.trim()) return;
    setIsChangingGroups(true);
    setGroupSwitcherError("");
    try {
      const response = await fetch(`${apiRoot}/groups`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({
          name: newGroupName.trim(),
          permissionCode: newGroupPermission,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (newGroupImage) {
        try {
          await uploadImage("/group/image", newGroupImage.file, result.group.id);
        } catch (reason) {
          await fetch(`${apiRoot}/group/delete`, {
            method: "POST",
            headers: apiHeaders(token, result.group.id),
          }).catch(() => undefined);
          throw reason;
        }
      }
      setNewGroupName("");
      if (newGroupImage) URL.revokeObjectURL(newGroupImage.previewUrl);
      setNewGroupImage(null);
      await loadGroups();
      switchGroup(result.group.id);
    } catch (reason) {
      setGroupSwitcherError(
        reason instanceof Error
          ? reason.message
          : "グループを作成できませんでした。",
      );
    } finally {
      setIsChangingGroups(false);
    }
  };

  const joinAnotherGroup = async () => {
    if (!joinGroupCode.trim()) return;
    setIsChangingGroups(true);
    setGroupSwitcherError("");
    try {
      const response = await fetch(`${apiRoot}/groups/join`, {
        method: "POST",
        headers: apiHeaders(token, activeGroupId),
        body: JSON.stringify({ inviteCode: joinGroupCode.trim() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setJoinGroupCode("");
      await loadGroups();
      switchGroup(result.group.id);
    } catch (reason) {
      setGroupSwitcherError(
        reason instanceof Error
          ? reason.message
          : "グループに参加できませんでした。",
      );
    } finally {
      setIsChangingGroups(false);
    }
  };

  const shareWalkToGroup = async ({
    groupId,
    text,
    image,
  }: {
    groupId: string;
    text: string;
    image?: Blob;
  }) => {
    const appendIfActive = (message: ChatMessage) => {
      if (groupId !== activeGroupId) return;
      setMessages((current) =>
        current.some((item) => item.id === message.id)
          ? current
          : [...current, message],
      );
    };
    if (image) {
      const source =
        image instanceof File
          ? image
          : new File([image], "osanpo.jpg", { type: "image/jpeg" });
      if (source.size <= 0) {
        throw new Error(
          "道の図を読み取れませんでした。もう一度送ってください。",
        );
      }
      const bytes = await source.arrayBuffer();
      if (bytes.byteLength <= 0) {
        throw new Error(
          "道の図を読み取れませんでした。もう一度送ってください。",
        );
      }
      const snapshot = new File([bytes], "osanpo.jpg", {
        type: source.type || "image/jpeg",
      });
      const file =
        snapshot.type === "image/jpeg" && snapshot.size <= 2 * 1024 * 1024
          ? snapshot
          : await compressImage(snapshot);
      const formData = new FormData();
      formData.append("file", file, file.name);
      formData.append("text", text);
      const response = await fetch(`${apiRoot}/messages/media`, {
        method: "POST",
        headers: mediaHeaders(token, groupId),
        body: formData,
      });
      const responseText = await response.text();
      let result: { error?: string; message?: ChatMessage } = {};
      try {
        result = responseText ? JSON.parse(responseText) : {};
      } catch {
        result = {};
      }
      if (response.status === 401) {
        throw new Error(
          "参加情報の有効期限が切れました。茶話会に入り直してから送ってください。",
        );
      }
      if (!response.ok || !result.message) {
        throw new Error(
          result.error ??
            "茶話会に送れませんでした。通信を確認してもう一度お試しください。",
        );
      }
      if (!result.message.attachment?.signedUrl) {
        throw new Error(
          "道の図を茶話会に表示できませんでした。もう一度送ってください。",
        );
      }
      appendIfActive(result.message);
      return;
    }
    const response = await fetch(`${apiRoot}/messages`, {
      method: "POST",
      headers: apiHeaders(token, groupId),
      body: JSON.stringify({ text }),
    });
    let result: { error?: string; message?: ChatMessage } = {};
    try {
      result = await response.json();
    } catch {
      result = {};
    }
    if (response.status === 401) {
      throw new Error(
        "参加情報の有効期限が切れました。茶話会に入り直してから送ってください。",
      );
    }
    if (!response.ok || !result.message) {
      throw new Error(
        image
          ? "道の図は茶話会に送れました。文章は送れなかったので、もう一度お試しください。"
          : (result.error ?? "茶話会に送れませんでした。"),
      );
    }
    appendIfActive(result.message);
  };

  const startIphoneHeldListen = (fromRetap: boolean) => {
    if (isIphoneDevice()) return;
    allowIphoneChatMic();
    iphoneListenFromRetapRef.current = fromRetap;
    iphoneMicLostRef.current = false;
    iphoneHeldListenRef.current?.stop();
    const session = listenLikeChatInput({
      accept: (text) => startupChoice(text) !== null,
      onMatch: (text) => startupHeardRef.current(text ?? ""),
      onUnrecognized: () => startupMissRef.current(),
      onFailed: () => {
        iphoneMicLostRef.current = true;
        startupFailRef.current();
      },
    });
    if (fromRetap) session.listenNow();
    else session.prime();
    iphoneHeldListenRef.current = session;
  };

  const iphoneTapGuideLayer = iphoneTapGuide ? (
    <button
      className="iphone-tap-guide"
      type="button"
      onClick={() => {
        setIphoneTapGuide(false);
        setIphoneSpeechReady(true);
        const spokeMissed = dmControlRef.current?.speakMissedGuide() === true;
        if (!spokeMissed) speakJapanese(visualStartupAnnouncement);
      }}
    >
      画面のどこかを、一度タップしてください
    </button>
  ) : null;

  const iphoneChatRetapLayer = iphoneChatRetap ? (
    <button
      className="iphone-tap-guide"
      type="button"
      onClick={() => {
        if (!iphoneChatWindowRef.current || iphoneChatMatchedRef.current) return;
        endVisualGuidance();
        setIphoneChatRetap(false);
        iphoneRetapShownRef.current = false;
        window.clearTimeout(iphoneWindowTimerRef.current);
        startIphoneHeldListen(true);
      }}
    >
      もう一度、画面を押してください
    </button>
  ) : null;

  if (showWalking) {
    const listedGroups = groups.map((group) => ({
      id: group.id,
      name: group.name,
    }));
    const walkShareGroups = !token
      ? []
      : listedGroups.some((group) => group.id === activeGroupId)
        ? listedGroups
        : [{ id: activeGroupId, name: groupName }, ...listedGroups];
    return (
      <>
        {iphoneTapGuideLayer}
        <WalkingApp
          defaultShareGroupId={token ? activeGroupId : ""}
          onBack={() => setShowWalking(false)}
          onSentToGroup={() => {
            setShowWalking(false);
            setScrollChatToEnd(true);
          }}
          onShareToGroup={token ? shareWalkToGroup : undefined}
          shareGroups={walkShareGroups}
        />
      </>
    );
  }

  if (!token || !profile) {
    return (
      <>
        {iphoneTapGuideLayer}
        <JoinScreen
          onJoined={handleJoined}
          onOpenWalk={() => setShowWalking(true)}
          onVisualSupportChange={updateVisualSupport}
          visualSupportEnabled={visualSupportEnabled}
        />
      </>
    );
  }

  const memberDirectory = (
    <>
      <h3>参加者 {members.length}人</h3>
      <p className="member-participation-help">
        いま茶話会を開いている人は「参加中」、画面を閉じて1分たつと「不参加」、今日まだ開いていない人は「未回答」です。
      </p>
      <div className="member-list">
        {members.map((member) => (
          <div className="member-row" key={member.name}>
            <div className="member-row__main">
              <div className={`avatar avatar--${member.avatar}`}>
                {member.imageUrl && <img alt="" src={member.imageUrl} />}
              </div>
              <div className="member-row__identity">
                <span>{member.name}</span>
                <small>
                  {member.name === profile.name ? "あなた" : ""}
                  {member.name === profile.name && member.isAdmin ? " · " : ""}
                  {member.isAdmin ? "管理者" : ""}
                </small>
              </div>
              {member.name !== profile.name &&
                (dmPeer === member.name ? (
                  <button
                    aria-label={`${member.name}さんとの通話を切る`}
                    className="member-call-button member-call-button--end"
                    onClick={() => dmControlRef.current?.hangUp()}
                  >
                    <PhoneIcon />
                  </button>
                ) : (
                  <button
                    aria-label={`${member.name}さんに電話をかける`}
                    className="member-call-button"
                    disabled={
                      dmPeer !== null || member.callStatus !== "available"
                    }
                    onClick={() => dmControlRef.current?.startCall(member.name)}
                  >
                    <PhoneIcon />
                  </button>
                ))}
            </div>
            <div className="member-row__meta">
              <span
                className={`member-participation member-participation--${
                  member.participation ?? "unanswered"
                }`}
              >
                {member.participation === "participating"
                  ? "参加中"
                  : member.participation === "not_participating"
                    ? "不参加"
                    : "未回答"}
              </span>
              <span
                className={`member-call-status member-call-status--${
                  member.callStatus ?? "offline"
                }`}
              >
                {member.callStatus === "available"
                  ? "通話可能"
                  : member.callStatus === "busy"
                    ? "通話中"
                    : "応答待機なし"}
              </span>
              {isAdmin && (
                <div className="member-admin-actions">
                  <button
                    disabled={memberActionName === member.name}
                    onClick={() => void changeMemberRole(member)}
                  >
                    {member.isAdmin ? "管理者を解除" : "管理者にする"}
                  </button>
                  {member.name !== profile.name && (
                    <button
                      className="remove-member-button"
                      disabled={memberActionName === member.name}
                      onClick={() => void removeMember(member)}
                    >
                      外す
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {groupError && (
        <button className="group-error" onClick={() => void loadGroup()}>
          {groupError} もう一度試す
        </button>
      )}
    </>
  );

  return (
    <div
      className={`chat-app theme-${themeColor} ${
        textSize === "large"
          ? "text-large"
          : textSize === "small"
            ? "text-small"
            : ""
      }`}
    >
      {iphoneTapGuideLayer}
      {iphoneChatRetapLayer}
      <header className="group-header">
        {visualSupportEnabled && (
          <button
            aria-expanded={!headerToolsCollapsed}
            aria-label={
              headerToolsCollapsed
                ? "通話とメニューを出す"
                : "通話とメニューを隠す"
            }
            className={`call-menu-toggle${
              headerToolsCollapsed ? " is-collapsed" : ""
            }`}
            onClick={() => setHeaderToolsCollapsed((collapsed) => !collapsed)}
            type="button"
          >
            <span aria-hidden="true" className="call-menu-toggle__mark" />
          </button>
        )}
        {visualSupportEnabled &&
          !showVoice &&
          (!headerToolsCollapsed || directCallAttention > 0) && (
          <div className="voice-join-banner" role="region" aria-label="通話">
            <button
              className="voice-join-banner__button"
              disabled={dmInCall || dmIncoming}
              onClick={joinGroupCallByButton}
              type="button"
            >
              グループ通話に参加する
            </button>
            <button
              aria-label={
                directCallAttention > 0
                  ? `1対1で電話する。着信${directCallAttention}件`
                  : "1対1で電話する"
              }
              className="voice-join-banner__button voice-direct-button"
              disabled={dmInCall || dmIncoming}
              onClick={openDirectCall}
              type="button"
            >
              1対1で電話する
              {directCallAttention > 0 && (
                <span className="group-unread-badge">
                  {directCallAttention > 99 ? "99+" : directCallAttention}
                </span>
              )}
            </button>
          </div>
        )}
        <div className="group-header__inner">
          <button
            aria-label="設定を開く"
            className="group-icon"
            onClick={() => {
              setGroupView("settings");
              setShowGroup(true);
              void loadGroup();
            }}
            type="button"
          >
            <span aria-hidden="true" className="group-icon__settings">⚙️</span>
            <span className="group-icon__label">設定</span>
            {totalGroupUnread > 0 && (
              <span className="group-unread-badge">
                {totalGroupUnread > 99 ? "99+" : totalGroupUnread}
              </span>
            )}
          </button>
          <button
            className="group-details"
            onClick={() => {
              setGroupView("settings");
              setShowGroup(true);
              void loadGroup();
            }}
          >
            <span className="group-details__title">
              {groupImageUrl && (
                <img alt="" src={groupImageUrl} />
              )}
              <h1>{groupName}</h1>
            </span>
          </button>
          <span
            className={`dm-listening ${dmListening ? "" : "is-off"}`}
            role="status"
          >
            {dmListening ? "📞 着信待ち中" : "📵 着信できません"}
          </span>
          <button
            aria-label="退出する"
            className="header-action header-action--leave"
            onClick={() => setShowLeaveConfirmation(true)}
            type="button"
          >
            <span aria-hidden="true" className="header-action__icon">🚪</span>
            <span>退出</span>
          </button>
        </div>
        {!(visualSupportEnabled && headerToolsCollapsed) && (
        <nav aria-label="メニュー" className="header-actions">
          <button
            aria-label="おさんぽ日和を開く"
            className="header-action"
            onClick={() => setShowWalking(true)}
          >
            <span aria-hidden="true" className="header-action__icon">🌿</span>
            <span>おさんぽ</span>
          </button>
          <button
            aria-label="グループで音声通話をする"
            className="header-action"
            onClick={() => setShowVoice(true)}
          >
            <span aria-hidden="true" className="header-action__icon">📱</span>
            <span>グループ通話</span>
          </button>
          <button
            aria-label={
              directCallAttention > 0
                ? `1対1で電話をする。着信${directCallAttention}件`
                : "1対1で電話をする"
            }
            className="header-action header-action--calls"
            onClick={() => {
              setDirectAssistedPick(false);
              setShowDirectCall(true);
            }}
          >
            <span aria-hidden="true" className="header-action__icon">📞</span>
            <span>1対1</span>
            {directCallAttention > 0 && (
              <span className="group-unread-badge">
                {directCallAttention > 99 ? "99+" : directCallAttention}
              </span>
            )}
          </button>
          <button
            aria-label="みんなで脳活タイムを開く"
            className="header-action"
            onClick={() => setShowBrain(true)}
          >
            <span aria-hidden="true" className="header-action__icon">
              <BrainIcon />
            </span>
            <span>脳活</span>
          </button>
          <button
            aria-label={`参加者と茶話会の切り替え、ご利用ガイドを見る（${members.length || 4}人が参加中）`}
            className="header-action"
            onClick={() => {
              setGroupView("members");
              setShowGroup(true);
              void loadGroup();
            }}
          >
            <span aria-hidden="true" className="header-action__icon">
              <PeopleIcon />
            </span>
            <span>参加者</span>
          </button>
        </nav>
        )}
      </header>

      <main className="chat-area">
        {loadError && (
          <button className="load-error" onClick={() => void loadMessages()}>
            {loadError}
            <span>もう一度試す</span>
          </button>
        )}
        {isLoading ? (
          <div className="initial-chat-loading" role="status">
            <div className="initial-chat-loading__icon">
              <PeopleIcon />
            </div>
            <strong>会話を準備しています</strong>
            <span>最新のメッセージを読み込んでいます</span>
            <div aria-hidden="true" className="initial-chat-loading__bar">
              <i />
            </div>
          </div>
        ) : (
          <div
            className={`message-list ${
              isPositioningMessages ? "is-positioning" : ""
            }`}
            aria-label="グループの会話"
          >
            {isLoadingOlder ? (
              <div className="history-loading" role="status">
                <span />
                過去の会話を読み込んでいます
              </div>
            ) : hasOlderMessages ? (
              <p className="history-guide">上へスクロールすると過去の会話を表示します</p>
            ) : messages.length > 0 ? (
              <p className="history-guide">これより前の会話はありません</p>
            ) : null}
            {[...messages, ...(pendingSend ? [pendingSend] : [])].map(
              (message, index, visibleMessages) => {
              const mine = message.sender === profile.name;
              const time = new Intl.DateTimeFormat("ja-JP", {
                hour: "numeric",
                minute: "2-digit",
                hour12: false,
              }).format(new Date(message.createdAt));
              const dateParts = tokyoChatDate(message.createdAt);
              const previousParts =
                index > 0 ? tokyoChatDate(visibleMessages[index - 1].createdAt) : null;
              const showDate = Boolean(
                dateParts && (!previousParts || dateParts.key !== previousParts.key),
              );
              const showYear = Boolean(
                dateParts &&
                  (previousParts
                    ? dateParts.year !== previousParts.year
                    : dateParts.year !== tokyoChatDate(new Date().toISOString())?.year),
              );
              const dateLine = showDate && dateParts ? (
                <p className="message-date">
                  {showYear ? `${dateParts.year}年${dateParts.label}` : dateParts.label}
                </p>
              ) : null;

              const unreadMarker =
                message.id === unreadIds[0] ? (
                  <div className="unread-divider">
                    <span>ここから新しいメッセージ</span>
                  </div>
                ) : null;

              if (message.kind === "system") {
                return (
                  <Fragment key={message.id}>
                    {dateLine}
                    {unreadMarker}
                    <article className="system-message">
                    <span>グループ名が変わりました</span>
                    <strong>「{message.groupName}」</strong>
                    <small>
                      {message.sender}さんが変更しました · {time}
                    </small>
                    </article>
                  </Fragment>
                );
              }

              return (
                <Fragment key={message.id}>
                  {dateLine}
                  {unreadMarker}
                  <article
                    className={`message-row ${mine ? "message-row--mine" : ""}`}
                  >
                  {!mine && (
                    <div className="sender">
                      <div className={`avatar avatar--${message.avatar}`}>
                        {members.find((member) => member.name === message.sender)
                          ?.imageUrl && (
                          <img
                            alt=""
                            src={
                              members.find(
                                (member) => member.name === message.sender,
                              )?.imageUrl
                            }
                          />
                        )}
                      </div>
                      <span>{message.sender}</span>
                    </div>
                  )}
                  <div className="message-bubble">
                    {message.attachment?.signedUrl &&
                      (message.attachment.kind === "image" ? (
                        <img
                          alt={message.attachment.fileName}
                          className="message-media"
                          loading="lazy"
                          src={message.attachment.signedUrl}
                        />
                      ) : (
                        <MessageVideo
                          fileName={message.attachment.fileName}
                          src={message.attachment.signedUrl}
                        />
                      ))}
                    <p>{message.text}</p>
                    <div className="message-actions">
                      <time>{message.pending ? "送信待ち" : time}</time>
                      {!message.pending && (
                        <button onClick={() => speakMessage(message.text)}>
                          読み上げ
                        </button>
                      )}
                    </div>
                  </div>
                  {mine && (
                    <span className="mine-label">
                      {profile.imageUrl && <img alt="" src={profile.imageUrl} />}
                      {profile.name}
                    </span>
                  )}
                  </article>
                </Fragment>
                );
              },
            )}
            <div aria-hidden="true" className="message-end" ref={messageEndRef} />
            <div className="app-credits">
              <span>茶話会・みんなで脳活 Ver1.00</span>
              <a
                href="https://ron-home-app.vercel.app/"
                rel="noopener noreferrer"
                target="_blank"
              >
                ヘルプ
              </a>
              <button onClick={() => setShowRetentionNotice(true)}>
                データ保存について
              </button>
            </div>
          </div>
        )}
      </main>

      {unreadIds.length > 0 && (
        <button className="new-messages-button" onClick={showUnreadMessages}>
          新しいメッセージ {unreadIds.length}件
        </button>
      )}

      <footer className="composer">
        {showLatestJump && (
          <button
            aria-label="一番新しい投稿へ戻る"
            className="jump-latest-button"
            onClick={jumpToLatest}
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path
                d="M12 4v13M6.5 12.5 12 19l5.5-6.5"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2.4"
              />
            </svg>
          </button>
        )}
        <div className="composer__inner">
          <input
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
            className="media-input"
            onChange={(event) =>
              void selectMediaFile(event.target.files?.[0])
            }
            ref={mediaInputRef}
            type="file"
          />
          {visualSupportEnabled ? null : (
            <div
              aria-label="返事のしかた"
              className="reply-tabs"
              role="tablist"
            >
              {(
                [
                  ["ai", "🤖", "おまかせ"],
                  ["voice", "🎤", "話す"],
                  ["write", "⌨", "書く"],
                ] as [ReplyMode, string, string][]
              ).map(([mode, icon, label]) => (
                <button
                  aria-selected={isReplyPanelOpen && replyMode === mode}
                  className={`reply-tab ${
                    isReplyPanelOpen && replyMode === mode ? "is-active" : ""
                  }`}
                  key={mode}
                  onClick={() => selectReplyMode(mode)}
                  role="tab"
                  type="button"
                >
                  <span aria-hidden="true" className="reply-tab__icon">
                    {icon}
                  </span>
                  {label}
                </button>
              ))}
            </div>
          )}
          {!visualSupportEnabled && isReplyPanelOpen && replyMode === "write" ? (
            <div className="writing-panel">
              <div className="writing-panel__heading">
                <label htmlFor="free-message">キーボードで書いて返事する</label>
                <button
                  aria-label="自由入力を閉じる"
                  className="close-button"
                  onClick={() => setIsReplyPanelOpen(false)}
                >
                  <CloseIcon />
                </button>
              </div>
              <textarea
                id="free-message"
                maxLength={500}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="返事を入力してください"
                ref={inputRef}
                rows={2}
                value={draft}
              />
              <button
                className="read-aloud-button"
                disabled={!draft.trim()}
                onClick={readDraftAloud}
                type="button"
              >
                {isSpeakingDraft ? "⏹ 読み上げを止める" : "🔊 読み上げて確認"}
              </button>
              <button
                className="reply-button reply-button--primary"
                disabled={!draft.trim()}
                onClick={() => prepareMessage(draft)}
              >
                内容を確認する
              </button>
              <button
                className="media-select-button"
                onClick={() => mediaInputRef.current?.click()}
              >
                写真・動画を送る
              </button>
            </div>
          ) : isReplyPanelOpen && replyMode === "voice" && visualSupportEnabled && !iphonePlainVoice ? (
            createPortal(
              <div
                aria-label="話して返事する"
                aria-modal="true"
                className="assisted-voice"
                role="dialog"
              >
                <VoiceInput
                  apiRoot={apiRoot}
                  cancelSignal={voiceCancelSignal}
                  restartSignal={assistedVoiceRestart}
                  startRef={assistedVoiceStartRef}
                  onCue={(done) => {
                    const short = assistedShortCueRef.current;
                    assistedShortCueRef.current = false;
                    const cue = short
                      ? visualCorrectCue
                      : "返事を話してください。終わったら、終わり、と言ってください。どうぞ。";
                    let armed = false;
                    let backupTimer = 0;
                    const finish = () => {
                      if (armed) return;
                      armed = true;
                      window.clearTimeout(backupTimer);
                      done();
                    };
                    if (isIphoneDevice()) endVisualGuidance();
                    if (!speakJapanese(cue, finish, finish)) {
                      finish();
                      return;
                    }
                    if (!isIphoneDevice()) {
                      backupTimer = window.setTimeout(finish, short ? 15000 : 12000);
                      return;
                    }
                    const started = Date.now();
                    let sawSpeech = false;
                    const backup = () => {
                      if (armed) return;
                      const synth = window.speechSynthesis;
                      const busy = synth.speaking || synth.pending;
                      if (busy) sawSpeech = true;
                      const elapsed = Date.now() - started;
                      if ((!sawSpeech && elapsed < 8000) || (busy && elapsed < 20000)) {
                        backupTimer = window.setTimeout(backup, 300);
                        return;
                      }
                      finish();
                    };
                    backupTimer = window.setTimeout(backup, 300);
                  }}
                  autoStart={
                    showConfirmation &&
                    voiceAutoMode &&
                    voiceConfirmationAutoStart
                  }
                  disabled={showVoice || dmInCall}
                  disabledReason="通話中は、話して入力を使えません。"
                  headers={apiHeaders(token, activeGroupId)}
                  onText={handleVoiceReply}
                  onListeningStart={() => {
                    setVoiceConfirmationAutoStart(false);
                    setVoiceAutoMode(true);
                  }}
                  onStatusChange={(status, error) => {
                    setVoiceInputBusy(status !== "idle");
                    setVoiceInputStatus(
                      error ||
                        (status === "starting"
                          ? "マイクを準備しています。"
                          : status === "listening"
                            ? showConfirmation
                              ? "聞いています。「送信」「修正」「取り消し」とお話しください。"
                              : "聞いています。終わったら、終わり、と言ってください。"
                            : status === "sending"
                              ? "文字にしています。少しお待ちください。"
                              : ""),
                    );
                  }}
                />
                <button
                  className="assisted-voice__close"
                  onClick={() => {
                    setVoiceAutoMode(false);
                    setVoiceConfirmationAutoStart(false);
                    setIsReplyPanelOpen(false);
                  }}
                  type="button"
                >
                  閉じる
                </button>
                <div className="assisted-voice__body">
                  <p className="writing-panel__lead" role="status">
                    「どうぞ」のあとで返事を話します。終わったら「終わり」と言ってください。緑のボタンでも終われます。青いボタンで閉じます。
                  </p>
                  {voiceInputStatus && (
                    <p className="voice-input__status" role="status">
                      {voiceInputStatus}
                    </p>
                  )}
                  <textarea
                    id="voice-message"
                    maxLength={500}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="話した内容がここに表示されます。"
                    rows={3}
                    value={draft}
                  />
                  <button
                    className="read-aloud-button"
                    disabled={!draft.trim()}
                    onClick={readDraftAloud}
                    type="button"
                  >
                    {isSpeakingDraft ? "読み上げを止める" : "もう一度読み上げる"}
                  </button>
                  <button
                    className="reply-button reply-button--primary"
                    disabled={!draft.trim()}
                    onClick={() => prepareMessage(draft)}
                  >
                    内容を確認する
                  </button>
                  {draft && (
                    <button
                      className="media-select-button"
                      onClick={() => {
                        stopSpeakingDraft();
                        setDraft("");
                      }}
                      type="button"
                    >
                      消して話し直す
                    </button>
                  )}
                </div>
              </div>,
              document.body,
            )
          ) : isReplyPanelOpen && replyMode === "voice" ? (
            <>
              <button
                aria-label="話す画面の背景を閉じて戻る"
                className="writing-panel-backdrop"
                onClick={() => {
                  setVoiceAutoMode(false);
                  setVoiceConfirmationAutoStart(false);
                  setIsReplyPanelOpen(false);
                }}
                type="button"
              />
              <div
                className={`writing-panel voice-panel writing-panel--sheet${
                  visualSupportEnabled && !iphonePlainVoice
                    ? " writing-panel--assisted"
                    : ""
                }${iphonePlainVoice ? " voice-panel--iphone-talk" : ""}`}
                role="dialog"
                aria-modal="true"
                aria-label="話して返事する"
              >
                <div className="writing-panel__heading">
                  <label htmlFor="voice-message">話して返事する</label>
                  <button
                    aria-label="話す画面を閉じる"
                    className="close-button close-button--labeled"
                    onClick={() => {
                      setVoiceAutoMode(false);
                      setVoiceConfirmationAutoStart(false);
                      if (iphonePlainVoice) {
                        stopSpeakingDraft();
                        setDraft("");
                      }
                      setIsReplyPanelOpen(false);
                    }}
                    type="button"
                  >
                    <CloseIcon />
                    <span>閉じる</span>
                  </button>
                </div>
                <p className="writing-panel__lead" role="status">
                  下の「話して入力」を押して話しかけてください。終わったら「閉じる」で戻れます。
                </p>
                <VoiceInput
                  apiRoot={apiRoot}
                  cancelSignal={voiceCancelSignal}
                  iphonePlainVoice={iphonePlainVoice}
                  autoStart={
                    visualSupportEnabled &&
                    !iphonePlainVoice &&
                    voiceAutoMode &&
                    voiceConfirmationAutoStart
                  }
                  disabled={showVoice || dmInCall}
                  disabledReason="通話中は、話して入力を使えません。"
                  headers={apiHeaders(token, activeGroupId)}
                  onText={handleVoiceReply}
                  onListeningStart={() => {
                    setVoiceConfirmationAutoStart(false);
                    if (!iphonePlainVoice) setVoiceAutoMode(true);
                  }}
                  onStatusChange={(status, error) => {
                    setVoiceInputBusy(status !== "idle");
                    setVoiceInputStatus(
                      error ||
                        (status === "starting"
                          ? "マイクを準備しています。"
                          : status === "listening"
                            ? "聞いています。お話しください。"
                            : status === "sending"
                              ? "文字にしています。少しお待ちください。"
                              : ""),
                    );
                  }}
                />
                {!iphonePlainVoice && (
                  <button
                    className="keyboard-mic-button"
                    onClick={() => {
                      setVoiceCancelSignal((signal) => signal + 1);
                      setVoiceInputStatus(
                        "キーボードに出たマイクを押してお話しください。話した文字は、下の欄に入ります。",
                      );
                      voiceDraftRef.current?.focus();
                    }}
                    type="button"
                  >
                    キーボードのマイクで話す
                  </button>
                )}
                {visualSupportEnabled && !iphonePlainVoice && (
                  <p className="visual-voice-command-help" role="status">
                    文章を話した後「送信」と言うと確認します。読み上げ後に「はい、送信」で送信、「修正」で言い直し、「取り消し」で中止できます。
                  </p>
                )}
                {voiceInputStatus && (
                  <p className="voice-input__status" role="status">
                    {voiceInputStatus}
                  </p>
                )}
                <textarea
                  id="voice-message"
                  maxLength={500}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="話した内容がここに表示されます。直すこともできます。"
                  ref={voiceDraftRef}
                  rows={3}
                  value={draft}
                />
                <button
                  className="read-aloud-button"
                  disabled={!draft.trim()}
                  onClick={readDraftAloud}
                  type="button"
                >
                  {isSpeakingDraft ? "⏹ 読み上げを止める" : "🔊 もう一度読み上げる"}
                </button>
                <button
                  className="reply-button reply-button--primary"
                  disabled={!draft.trim()}
                  onClick={() => prepareMessage(draft)}
                >
                  内容を確認する
                </button>
                {draft && (
                  <button
                    className="media-select-button"
                    onClick={() => {
                      stopSpeakingDraft();
                      setDraft("");
                    }}
                    type="button"
                  >
                    消して話し直す
                  </button>
                )}
                <button
                  className="writing-panel__close-bottom"
                  onClick={() => {
                    setVoiceAutoMode(false);
                    setVoiceConfirmationAutoStart(false);
                    setIsReplyPanelOpen(false);
                  }}
                  type="button"
                >
                  閉じる
                </button>
              </div>
            </>
          ) : !visualSupportEnabled && isReplyPanelOpen ? (
            <div className="expanded-replies">
              <div className="expanded-replies__heading">
                <strong>返信を選ぶ</strong>
                <button
                  aria-label="返信一覧を閉じる"
                  className="close-button"
                  onClick={() => setIsReplyPanelOpen(false)}
                >
                  <CloseIcon />
                </button>
              </div>
              <div className="reply-actions">
                {isLoadingSuggestions && (
                  <div className="suggestion-status" role="status">
                    <span className="loading-dot" />
                    会話に合う返信案を考えています…
                  </div>
                )}
                {suggestions.map((suggestion, index) => (
                  <button
                    className={`reply-button ${
                      index === 0
                        ? "reply-button--primary"
                        : "reply-button--secondary"
                    }`}
                    key={suggestion}
                    onClick={() => selectSuggestion(suggestion)}
                  >
                    {suggestion} と返す
                  </button>
                ))}
                {suggestionError && (
                  <button
                    className="suggestion-refresh"
                    disabled={isLoadingSuggestions}
                    onClick={() => {
                      trackEvent("ai_retry");
                      void loadSuggestions(true);
                    }}
                  >
                    <span>{suggestionError}</span>
                    {isLoadingSuggestions ? "作成中…" : "AIでもう一度作る"}
                  </button>
                )}
                <button
                  className="write-own-button"
                  onClick={() => {
                    trackEvent("free_input_opened");
                    selectReplyMode("write");
                  }}
                >
                  ほかの言葉で返事する
                </button>
                <button
                  className="media-select-button"
                  onClick={() => mediaInputRef.current?.click()}
                >
                  写真・動画を送る
                </button>
              </div>
            </div>
          ) : !visualSupportEnabled ? (
            <div className="compact-reply">
              {replyMode === "ai" ? (
                <button
                  className="compact-suggestion"
                  onClick={() =>
                    selectSuggestion(suggestions[0] ?? fallbackSuggestions[0])
                  }
                >
                  <span>{suggestions[0] ?? fallbackSuggestions[0]}</span>
                  <small>この言葉で返す</small>
                </button>
              ) : replyMode === "write" ? (
                <button
                  className="compact-suggestion"
                  onClick={() => selectReplyMode(replyMode)}
                >
                  <span>⌨ 書いて返事する</span>
                  <small>押すと始まります</small>
                </button>
              ) : null}
              {isLoadingSuggestions && (
                <span className="compact-loading" aria-label="返信案を更新中" />
              )}
            </div>
          ) : null}
          {visualSupportEnabled && (
            <button
              className="talk-chat-button"
              onClick={startTalkChat}
              type="button"
            >
              話してチャット
            </button>
          )}
          <div className="app-copyright">© Ron AI Systems. All rights reserved.</div>
        </div>
      </footer>

      {showVoice && (
        <VoiceCall
          apiRoot={apiRoot}
          headers={apiHeaders(token, activeGroupId)}
          myName={profile.name}
          onClose={() => {
            setShowVoice(false);
            setVoiceAutoJoin(false);
          }}
          autoJoin={voiceAutoJoin}
          announce={
            visualSupportEnabled && voiceAutoJoin ? speakJapanese : undefined
          }
          assisted={visualSupportEnabled}
          speak={visualSupportEnabled ? speakJapanese : undefined}
          endGuidance={visualSupportEnabled ? stopVisualGuidance : undefined}
        />
      )}

      <DirectCall
        key={activeGroupId}
        apiRoot={apiRoot}
        announce={speakJapanese}
        headers={apiHeaders(token, activeGroupId)}
        members={members}
        myName={profile.name}
        notify={(title, body, tag) => {
          if (
            notificationsEnabledRef.current &&
            "Notification" in window &&
            Notification.permission === "granted"
          ) {
            void showSystemNotification(title, body, tag, true);
          }
        }}
        onClosePanel={() => {
          setShowDirectCall(false);
          setDirectAssistedPick(false);
        }}
        onReturnedHome={() => {
          if (visualSupportEnabledRef.current) speakJapanese(visualReturnHome);
        }}
        assistedPick={directAssistedPick}
        onBusyChange={setDmInCall}
        onIncomingChange={setDmIncoming}
        onCallsLeftChange={setDmCallsLeft}
        onCallPeerChange={setDmPeer}
        controlRef={dmControlRef}
        onListeningChange={setDmListening}
        visualSupportEnabled={visualSupportEnabled}
        onMissedCount={(count) => {
          missedCountRef.current = count;
          setDmMissedCount(count);
        }}
        onVisualGuideReady={handleGuideReady}
        iphoneSpeechReady={iphoneSpeechReady}
        endGuidance={visualSupportEnabled ? stopVisualGuidance : undefined}
        showPanel={showDirectCall}
      />

      {showBrain && (
        <BrainPanel
          activeGroupId={activeGroupId}
          isAdmin={isAdmin}
          members={members}
          onClose={() => setShowBrain(false)}
          onTrack={trackEvent}
          profile={profile}
          token={token}
        />
      )}

      {showRetentionNotice && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="retention-notice-title"
            aria-modal="true"
            className="confirm-dialog retention-notice"
            role="dialog"
          >
            <button
              aria-label="データ保存について閉じる"
              className="dialog-close"
              onClick={() => setShowRetentionNotice(false)}
            >
              <CloseIcon />
            </button>
            <p className="dialog-eyebrow">データ保存の注意事項</p>
            <h2 id="retention-notice-title">保存期間について</h2>
            <ul>
              <li>通常の会話は90日間保存します。</li>
              <li>画像・動画とシステムのお知らせは30日間保存します。</li>
              <li>会話が500件を超えた場合は、古いものから削除します。</li>
              <li>グループを削除した場合は、関連データも削除します。</li>
            </ul>
            <p className="dialog-note">
              保存期限を過ぎたデータは定期処理で削除されます。処理のタイミングにより、画面への反映まで時間がかかる場合があります。
            </p>
            <button
              className="dialog-button dialog-button--send retention-notice__close"
              onClick={() => setShowRetentionNotice(false)}
            >
              確認しました
            </button>
          </section>
        </div>
      )}

      {showLeaveConfirmation && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="leave-confirm-title"
            aria-modal="true"
            className="confirm-dialog"
            role="alertdialog"
          >
            <button
              aria-label="退出確認を閉じる"
              className="dialog-close"
              onClick={() => setShowLeaveConfirmation(false)}
            >
              <CloseIcon />
            </button>
            <p className="dialog-eyebrow">退出の確認</p>
            <h2 id="leave-confirm-title">{appName}から退出しますか？</h2>
            <p className="dialog-note">
              退出すると、この端末では茶話会の電話（着信）に気づけなくなります。よろしいですか？
              この端末の参加状態を解除します。これまでの会話内容は削除されません。
              この端末から共有した位置は削除されます。
            </p>
            {leavingError && <p className="form-error" role="alert">{leavingError}</p>}
            <div className="dialog-actions">
              <button
                className="dialog-button dialog-button--back"
                disabled={isLeaving}
                onClick={() => setShowLeaveConfirmation(false)}
              >
                戻る
              </button>
              <button
                className="dialog-button delete-confirm-button"
                disabled={isLeaving}
                onClick={async () => {
                  setIsLeaving(true);
                  setLeavingError("");
                  try {
                    await locationSharing.stopAll();
                    setShowLeaveConfirmation(false);
                    leaveSession();
                  } catch {
                    setLeavingError("位置共有を停止できないため退出できません。通信を確認してもう一度お試しください。");
                  } finally {
                    setIsLeaving(false);
                  }
                }}
              >
                {isLeaving ? "位置共有を停止しています…" : "退出する"}
              </button>
            </div>
          </section>
        </div>
      )}

      {showConfirmation && (
        <div className="dialog-backdrop dialog-backdrop--front">
          <section
            aria-labelledby="confirm-title"
            aria-modal="true"
            className="confirm-dialog"
            role="dialog"
          >
            <button
              aria-label="確認画面を閉じる"
              className="dialog-close"
              onClick={cancelConfirmation}
            >
              <CloseIcon />
            </button>
            <p className="dialog-eyebrow">送信前の確認</p>
            <h2 id="confirm-title" ref={confirmationHeadingRef} tabIndex={-1}>
              この返事を送りますか？
            </h2>
            <div className="message-preview">{pendingMessage}</div>
            <p className="dialog-note">
              {visualSupportEnabled &&
              replyMode === "voice" &&
              isReplyPanelOpen &&
              !iphonePlainVoice
                ? "「送信」と話すか、「送る」を押すと送信します。「修正」で話し直し、「取り消し」でやめます。"
                : "「送る」を押すまで、自動で送信されることはありません。"}
            </p>
            {visualSupportEnabled &&
              replyMode === "voice" &&
              isReplyPanelOpen &&
              !iphonePlainVoice && (
              <>
                {voiceInputStatus && <p role="status">{voiceInputStatus}</p>}
                <button
                  className="read-aloud-button"
                  disabled={showVoice || dmInCall || voiceInputBusy}
                  onClick={() => {
                    setVoiceAutoMode(true);
                    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
                    setVoiceConfirmationAutoStart(true);
                  }}
                  type="button"
                >
                  🎤 声で答える
                </button>
              </>
            )}
            <div className="dialog-actions">
              <button
                className="dialog-button dialog-button--back"
                disabled={isSending}
                onClick={cancelConfirmation}
              >
                戻る
              </button>
              <button
                className="dialog-button dialog-button--send"
                disabled={isSending}
                onClick={() => {
                  sendMessage();
                }}
              >
                <SendIcon />
                {isSending ? "送信中…" : "送る"}
              </button>
            </div>
          </section>
        </div>
      )}

      {selectedMedia && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="media-confirm-title"
            aria-modal="true"
            className="confirm-dialog media-confirm-dialog"
            role="dialog"
          >
            <button
              aria-label="ファイル送信をやめる"
              className="dialog-close"
              disabled={isSendingMedia}
              onClick={clearSelectedMedia}
            >
              <CloseIcon />
            </button>
            <p className="dialog-eyebrow">送信前の確認</p>
            <h2 id="media-confirm-title">
              この{selectedMedia.kind === "image" ? "画像" : "動画"}を送りますか？
            </h2>
            {selectedMedia.kind === "image" ? (
              <img
                alt="送信する画像の確認"
                className="media-preview"
                src={selectedMedia.previewUrl}
              />
            ) : (
              <video
                className="media-preview"
                controls
                playsInline
                preload="metadata"
                src={selectedMedia.previewUrl}
              />
            )}
            <p className="media-size-note">
              {selectedMedia.kind === "image"
                ? "画像は通信量を抑えるため縮小されています"
                : "動画は自動再生されません。60秒・50MBまで送信できます"}{" "}
              · {(selectedMedia.file.size / 1024 / 1024).toFixed(1)}MB
            </p>
            {mediaError && (
              <p className="form-error media-upload-error" role="alert">
                {mediaError}
              </p>
            )}
            <div className="dialog-actions">
              <button
                className="dialog-button dialog-button--back"
                disabled={isSendingMedia}
                onClick={clearSelectedMedia}
              >
                やめる
              </button>
              <button
                className="dialog-button dialog-button--send"
                disabled={isSendingMedia}
                onClick={sendMedia}
              >
                {isSendingMedia ? "送信しています…" : "送信する"}
              </button>
            </div>
          </section>
        </div>
      )}

      {mediaError && !selectedMedia && (
        <div className="media-error-toast" role="alert">
          <span>{mediaError}</span>
          <button onClick={() => setMediaError("")}>閉じる</button>
        </div>
      )}

      {showGroups && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="groups-title"
            aria-modal="true"
            className="group-panel group-switcher"
            role="dialog"
            style={groupsSheet.panelStyle}
          >
            <SheetHandle {...groupsSheet.handleProps} />
            {activeGroupId && (
              <button
                aria-label="茶話会一覧を閉じる"
                className="dialog-close"
                onClick={() => setShowGroups(false)}
              >
                <CloseIcon />
              </button>
            )}
            <p className="dialog-eyebrow">参加している茶話会</p>
            <h2 id="groups-title">茶話会を選ぶ</h2>

            <div className="group-list">
              {groups.map((group) => (
                <button
                  className={group.id === activeGroupId ? "is-active" : ""}
                  key={group.id}
                  onClick={() => switchGroup(group.id)}
                >
                  <span className="group-list__image">
                    <img
                      alt=""
                      className={group.imageUrl ? "has-image" : ""}
                      src={group.imageUrl || "/assets/9cbab.svg"}
                    />
                  </span>
                  <span className="group-list__content">
                    <strong>{group.name}</strong>
                    <small>
                      {group.latestMessage
                        ? group.latestMessage.hasAttachment
                          ? `${group.latestMessage.sender}さんからファイル`
                          : `${group.latestMessage.sender}さん: ${group.latestMessage.text}`
                        : "まだメッセージはありません"}
                    </small>
                  </span>
                  <span className="group-list__status">
                    {(group.unreadCount ?? 0) > 0 && (
                      <b>{group.unreadCount}</b>
                    )}
                    <small>
                      {group.id === activeGroupId ? "表示中" : "開く"}
                    </small>
                  </span>
                </button>
              ))}
            </div>

            <div className="group-switcher__section">
              <label htmlFor="new-group-name">新しい茶話会を作る</label>
              <div>
                <input
                  id="new-group-name"
                  maxLength={20}
                  onChange={(event) => setNewGroupName(event.target.value)}
                  placeholder="茶話会の名前"
                  value={newGroupName}
                />
                <button
                  disabled={
                    isChangingGroups ||
                    !newGroupName.trim() ||
                    !newGroupPermission.trim()
                  }
                  onClick={createGroup}
                >
                  作る
                </button>
              </div>
              <input
                autoComplete="off"
                onChange={(event) => setNewGroupPermission(event.target.value)}
                placeholder="許可コード（運用者から聞いたコード）"
                value={newGroupPermission}
              />
              <label
                className="image-picker-label"
                htmlFor="new-group-image"
              >
                茶話会画像（任意・1枚）
              </label>
              <input
                accept="image/jpeg,image/png,image/webp"
                className="profile-image-input"
                id="new-group-image"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  if (newGroupImage) {
                    URL.revokeObjectURL(newGroupImage.previewUrl);
                  }
                  setNewGroupImage({
                    file,
                    previewUrl: URL.createObjectURL(file),
                  });
                }}
                type="file"
              />
              {newGroupImage && (
                <div className="profile-image-preview group-image-preview">
                  <img alt="新しい茶話会の画像" src={newGroupImage.previewUrl} />
                  <button
                    onClick={() => {
                      URL.revokeObjectURL(newGroupImage.previewUrl);
                      setNewGroupImage(null);
                    }}
                  >
                    画像を外す
                  </button>
                </div>
              )}
            </div>

            <div className="group-switcher__section">
              <label htmlFor="join-group-code">招待コードで参加する</label>
              <div>
                <input
                  autoCapitalize="characters"
                  id="join-group-code"
                  onChange={(event) => setJoinGroupCode(event.target.value)}
                  placeholder="招待コード"
                  value={joinGroupCode}
                />
                <button
                  disabled={isChangingGroups || !joinGroupCode.trim()}
                  onClick={joinAnotherGroup}
                >
                  参加
                </button>
              </div>
            </div>

            {groupSwitcherError && (
              <p className="form-error" role="alert">
                {groupSwitcherError}
              </p>
            )}
          </section>
        </div>
      )}

      {showGroup && (
        <div className="dialog-backdrop">
          <section
            aria-labelledby="group-panel-title"
            aria-modal="true"
            className={`group-panel${
              groupView === "members" ? " group-panel--members" : ""
            }`}
            role="dialog"
            style={groupSheet.panelStyle}
          >
            <SheetHandle {...groupSheet.handleProps} />
            <button
              aria-label="参加者画面を閉じる"
              className="dialog-close"
              onClick={() => setShowGroup(false)}
            >
              <CloseIcon />
            </button>
            {groupView === "members" ? (
              <>
                <p className="dialog-eyebrow">選択中の茶話会</p>
                <h2 id="group-panel-title">{groupName}</h2>
                <button
                  className="members-switch"
                  onClick={() => {
                    setShowGroup(false);
                    setShowGroups(true);
                    void loadGroups();
                  }}
                  type="button"
                >
                  茶話会を切り替える
                  {totalGroupUnread > 0 ? `（未読 ${totalGroupUnread}件）` : ""}
                </button>
                {memberDirectory}
                <button
                  className="members-guide"
                  onClick={() => setShowDocuments(true)}
                  type="button"
                >
                  ご利用ガイド・PR資料
                </button>
              </>
            ) : (
              <>
            <p className="dialog-eyebrow">招待された方だけのグループ</p>
            <h2 id="group-panel-title">参加者と招待・設定</h2>
            <button
              className="group-settings-switch"
              onClick={() => {
                setShowGroup(false);
                setShowGroups(true);
                void loadGroups();
              }}
              type="button"
            >
              茶話会を切り替える{totalGroupUnread > 0 ? `（未読 ${totalGroupUnread}件）` : ""}
            </button>
            <LocationSharingPanel sharing={locationSharing} />

            <div className="image-setting">
              <div className={`avatar avatar--${members.find((member) => member.name === profile.name)?.avatar ?? "mint"}`}>
                {profile.imageUrl && <img alt="" src={profile.imageUrl} />}
              </div>
              <div className="image-setting__content">
                <strong>あなたの参加者画像</strong>
                <span>この茶話会で表示する画像です</span>
                <div className="image-setting__actions">
                  <label
                    className={isSavingProfileImage ? "is-disabled" : ""}
                    htmlFor="profile-image-change"
                  >
                    {profile.imageUrl ? "画像を変更" : "画像を設定"}
                  </label>
                  <input
                    accept="image/jpeg,image/png,image/webp"
                    disabled={isSavingProfileImage}
                    id="profile-image-change"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (file) void changeProfileImage(file);
                    }}
                    type="file"
                  />
                  {profile.imageUrl && (
                    <button
                      disabled={isSavingProfileImage}
                      onClick={() => void deleteProfileImage()}
                    >
                      削除
                    </button>
                  )}
                </div>
              </div>
            </div>

            {isAdmin && (
              <div className="image-setting">
                <div className="group-image-thumbnail">
                  <img
                    alt=""
                    className={groupImageUrl ? "has-image" : ""}
                    src={groupImageUrl || "/assets/9cbab.svg"}
                  />
                </div>
                <div className="image-setting__content">
                  <strong>茶話会画像</strong>
                  <span>一覧と画面上部に表示します</span>
                  <div className="image-setting__actions">
                    <label
                      className={isSavingGroupImage ? "is-disabled" : ""}
                      htmlFor="group-image-change"
                    >
                      {groupImageUrl ? "画像を変更" : "画像を設定"}
                    </label>
                    <input
                      accept="image/jpeg,image/png,image/webp"
                      disabled={isSavingGroupImage}
                      id="group-image-change"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void changeGroupImage(file);
                      }}
                      type="file"
                    />
                    {groupImageUrl && (
                      <button
                        disabled={isSavingGroupImage}
                        onClick={() => void deleteGroupImage()}
                      >
                        削除
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {isAdmin ? (
              <div className="group-name-editor">
                <label htmlFor="group-name">グループ名</label>
                <div>
                  <input
                    id="group-name"
                    maxLength={20}
                    onChange={(event) => setGroupNameDraft(event.target.value)}
                    value={groupNameDraft}
                  />
                  <button
                    disabled={
                      isSavingGroupName ||
                      !groupNameDraft.trim() ||
                      groupNameDraft.trim() === groupName
                    }
                    onClick={saveGroupName}
                  >
                    {isSavingGroupName ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            ) : (
              <p className="admin-note">
                グループの設定は管理者が行います。
              </p>
            )}

            <div className="invite-card">
              <span>現在の招待コード</span>
              <strong>{inviteCode || "読み込み中…"}</strong>
              <button
                className="copy-code-button"
                disabled={!inviteCode}
                onClick={copyInviteCode}
                type="button"
              >
                コードをコピー
              </button>
              {inviteShareText && (
                <pre className="invite-share-preview">{inviteShareText}</pre>
              )}
              <button
                className="invite-share-button"
                disabled={!inviteShareText}
                onClick={() => void shareInviteFromGroup()}
                type="button"
              >
                未参加者に送る
              </button>
              {inviteShareNote && (
                <p className="invite-share-note" role="status">
                  {inviteShareNote}
                </p>
              )}
            </div>
            {isAdmin && adminReturnCode && (
              <div className="invite-card">
                <span>管理者の再入室コード（人に教えない）</span>
                <strong>{adminReturnCode}</strong>
                <button
                  className="copy-code-button"
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(adminReturnCode)
                      .then(() => setGroupError(""))
                  }
                >
                  コードをコピー
                </button>
              </div>
            )}
            {isAdmin && (
              <button
                className="rotate-code-button"
                disabled={isRotatingCode}
                onClick={rotateInviteCode}
              >
                {isRotatingCode
                  ? "作り直しています…"
                  : "招待コードを作り直す"}
              </button>
            )}

            <section className="support-card" aria-labelledby="support-title">
              <p className="support-card__eyebrow">茶話会へのご支援</p>
              <h3 id="support-title">茶話会の運営を応援する</h3>
              <p>
                1回500円の任意のご支援です。支援の有無によって、アプリの機能や利用条件は変わりません。
              </p>
              <a
                className="support-card__button"
                href="https://buy.stripe.com/bJedR95xrgWRcBCehRgUM00"
                rel="noopener noreferrer"
                target="_blank"
              >
                支援ページを開く
              </a>
              <small>
                領収書メールを送るには、Stripe側でメールアドレスの収集と領収書送信を有効にしてください。
                返金のご相談はお問い合わせ窓口で個別に承ります。
              </small>
            </section>

            <div className="notification-setting">
              <div>
                <strong>新着メッセージの通知</strong>
                <span>
                  {notificationsEnabled
                    ? "アプリを閉じているときも通知を受け取ります"
                    : "新着メッセージを端末へ通知します"}
                </span>
              </div>
              <button
                disabled={isNotificationBusy}
                onClick={
                  notificationsEnabled
                    ? disableNotifications
                    : enableNotifications
                }
              >
                {isNotificationBusy
                  ? "設定中…"
                  : notificationsEnabled
                    ? "停止する"
                    : "有効にする"}
              </button>
            </div>
            <button
              className="notification-detail-button"
              onClick={() =>
                setShowNotificationSettings((current) => !current)
              }
            >
              {showNotificationSettings ? "通知設定を閉じる" : "通知を詳しく設定"}
            </button>
            <button
              className="notification-test-button"
              disabled={isNotificationBusy}
              onClick={testNotification}
            >
              テスト通知を送る
            </button>
            {showNotificationSettings && (
              <div className="notification-options">
                <label>
                  <span>
                    <strong>本文を表示</strong>
                    <small>通知に送信者名と文章を表示します</small>
                  </span>
                  <input
                    checked={notificationPreview}
                    onChange={(event) =>
                      updateNotificationPreview(event.target.checked)
                    }
                    type="checkbox"
                  />
                </label>
                <label>
                  <span>
                    <strong>設定変更も通知</strong>
                    <small>グループ名や管理者の変更を知らせます</small>
                  </span>
                  <input
                    checked={notifySystemMessages}
                    onChange={(event) =>
                      updateSystemNotifications(event.target.checked)
                    }
                    type="checkbox"
                  />
                </label>
                <label>
                  <span>
                    <strong>夜間は通知しない</strong>
                    <small>午後8時から午前8時まで通知を止めます</small>
                  </span>
                  <input
                    checked={quietHours}
                    onChange={(event) =>
                      updateQuietHours(event.target.checked)
                    }
                    type="checkbox"
                  />
                </label>
                <label>
                  <span>
                    <strong>アプリアイコンに未読件数</strong>
                    <small>
                      {isDesktopDevice()
                        ? "PCのタブと、インストールしたアプリのアイコンへ、未読と1対1の着信件数を表示します"
                        : "setAppBadge" in navigator
                          ? "ホーム画面のアイコンへ、未読と1対1の着信件数を表示します"
                          : "この端末ではOSバッジに未対応です。画面内には表示します"}
                    </small>
                  </span>
                  <span className="app-badge-preview" aria-hidden="true">
                    <img
                      alt=""
                      height="38"
                      src="/pwa-icon-192.png"
                      width="38"
                    />
                    <b>{appIconBadgeCount || 1}</b>
                  </span>
                  <input
                    checked={appBadgeEnabled}
                    onChange={(event) =>
                      updateAppBadge(event.target.checked)
                    }
                    type="checkbox"
                  />
                </label>
              </div>
            )}
            {notificationMessage && (
              <p className="notification-message" role="status">
                {notificationMessage}
              </p>
            )}

            <div className="install-setting">
              <div className="install-setting__icon">
                <img alt="" height="28" src="/assets/9cbab.svg" width="28" />
              </div>
              <div>
                <strong>アプリとして使う</strong>
                <span>
                  {isInstalled
                    ? "この端末にインストール済みです"
                    : "ホーム画面からすぐに開けます"}
                </span>
              </div>
              {!isInstalled && (
                <button onClick={installApp}>
                  {canInstall ? "インストール" : "追加方法"}
                </button>
              )}
            </div>
            {showInstallInstructions && !isInstalled && (
              <div className="install-instructions">
                <strong>ホーム画面への追加方法</strong>
                <ol>
                  <li>ブラウザの共有またはメニューボタンを押す</li>
                  <li>「ホーム画面に追加」または「アプリをインストール」を選ぶ</li>
                  <li>「追加」を押す</li>
                </ol>
                <button onClick={() => setShowInstallInstructions(false)}>
                  閉じる
                </button>
              </div>
            )}

            <div className="text-size-setting">
              <div>
                <strong>文字の大きさ</strong>
                <span>この端末だけに設定されます</span>
              </div>
              <div className="text-size-buttons">
                <button
                  aria-pressed={textSize === "small"}
                  className={textSize === "small" ? "is-active" : ""}
                  onClick={() => setTextSize("small")}
                >
                  小さく
                </button>
                <button
                  aria-pressed={textSize === "normal"}
                  className={textSize === "normal" ? "is-active" : ""}
                  onClick={() => setTextSize("normal")}
                >
                  標準
                </button>
                <button
                  aria-pressed={textSize === "large"}
                  className={textSize === "large" ? "is-active" : ""}
                  onClick={() => setTextSize("large")}
                >
                  大きく
                </button>
              </div>
            </div>

            <label className="visual-support-setting">
              <span>
                <strong>視覚サポート</strong>
                <small>起動・新着・電話着信を読み上げます。周囲に聞こえる場合があります。</small>
              </span>
              <input
                checked={visualSupportEnabled}
                onChange={(event) => updateVisualSupport(event.target.checked)}
                type="checkbox"
              />
            </label>

            <div className="theme-setting">
              <div>
                <strong>画面の色</strong>
                <span>この端末だけに設定されます</span>
              </div>
              <div className="theme-buttons" role="group" aria-label="画面の色">
                {(
                  [
                    ["green", "緑"],
                    ["pink", "ピンク"],
                    ["blue", "ブルー"],
                    ["black", "黒"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    aria-pressed={themeColor === value}
                    className={themeColor === value ? "is-active" : ""}
                    key={value}
                    onClick={() => setTheme(value)}
                  >
                    <span className={`theme-swatch theme-swatch--${value}`} />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="analytics-setting">
              <div>
                <strong>匿名の利用記録</strong>
                <span>会話内容や名前は記録しません</span>
              </div>
              <button
                className={analyticsEnabled ? "is-active" : ""}
                onClick={() => setAnalyticsPreference(!analyticsEnabled)}
              >
                {analyticsEnabled ? "記録中" : "停止中"}
              </button>
            </div>

            {isAdmin && <div className="usage-report">
              <div className="usage-report__heading">
                <strong>試用レポート</strong>
                <button onClick={() => void loadAnalyticsSummary()}>
                  更新
                </button>
              </div>
              <div className="usage-report__grid">
                <div>
                  <strong>{analyticsSummary.suggestion_selected ?? 0}</strong>
                  <span>返信案を選択</span>
                </div>
                <div>
                  <strong>{analyticsSummary.free_input_opened ?? 0}</strong>
                  <span>自由入力を利用</span>
                </div>
                <div>
                  <strong>{analyticsSummary.send_undone ?? 0}</strong>
                  <span>送信を取消</span>
                </div>
                <div>
                  <strong>{analyticsSummary.read_aloud ?? 0}</strong>
                  <span>読み上げを利用</span>
                </div>
              </div>
            </div>}

            {memberDirectory}
            <div className="document-downloads">
              <strong>ご利用ガイド・PR資料</strong>
              <button onClick={() => setShowDocuments(true)}>
                資料を見る・保存する
              </button>
            </div>
            {isAdmin && canDeleteGroup && (
              <div className="danger-zone">
                <strong>グループの削除</strong>
                <p>管理者だけが、このグループと会話を削除できます。</p>
                <button onClick={() => setShowDeleteGroup(true)}>
                  このグループを削除
                </button>
              </div>
            )}
              </>
            )}
          </section>
        </div>
      )}

      {showDocuments && (
        <DocumentsViewer onClose={() => setShowDocuments(false)} />
      )}

      {showDeleteGroup && isAdmin && canDeleteGroup && (
        <div className="dialog-backdrop destructive-backdrop">
          <section
            aria-labelledby="delete-group-title"
            aria-modal="true"
            className="confirm-dialog delete-group-dialog"
            role="alertdialog"
          >
            <p className="delete-eyebrow">取り消すことはできません</p>
            <h2 id="delete-group-title">「{groupName}」を削除しますか？</h2>
            <div className="delete-warning">
              <strong>削除されるもの</strong>
              <ul>
                <li>すべてのチャット本文</li>
                <li>参加者と管理者の情報</li>
                <li>招待コードとグループ設定</li>
                <li>匿名の試用レポート</li>
              </ul>
            </div>
            <p className="dialog-note">
              削除後は、ほかの参加者もこのグループを開けなくなります。
            </p>
            <div className="dialog-actions">
              <button
                className="dialog-button dialog-button--back"
                disabled={isDeletingGroup}
                onClick={() => setShowDeleteGroup(false)}
              >
                削除しない
              </button>
              <button
                className="dialog-button delete-confirm-button"
                disabled={isDeletingGroup}
                onClick={deleteGroup}
              >
                {isDeletingGroup ? "削除しています…" : "すべて削除する"}
              </button>
            </div>
          </section>
        </div>
      )}

      {sentNotice && !visualSupportEnabled && (
        <div className="sent-notice" role="status">
          {showGroup ? "招待コードをコピーしました" : "返事を送りました"}
        </div>
      )}

      {pendingSend && (
        <div className="undo-toast" role="status">
          <span>5秒後に送信します</span>
          <button onClick={undoSend}>送信を取り消す</button>
        </div>
      )}
    </div>
  );
}
