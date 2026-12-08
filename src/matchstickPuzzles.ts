export type StickMove = { from: string; to: string }

export type MatchstickSlot = {
  id: string
  x: number
  y: number
  w: number
  h: number
  filled: boolean
  rotate?: number
  origin?: string
}

export type MatchstickPuzzle = {
  id: string
  level: "やさしい" | "ふつう" | "チャレンジ"
  instruction: string
  answer: string
  boardLabel: string
  boardWidth: number
  boardHeight: number
  slots: MatchstickSlot[]
  moves: StickMove[]
}

const segmentBox: Record<string, [number, number, number, number]> = {
  a: [16, 0, 42, 26],
  f: [0, 16, 26, 50],
  b: [46, 16, 26, 50],
  g: [16, 52, 42, 26],
  e: [0, 66, 26, 50],
  c: [46, 66, 26, 50],
  d: [16, 102, 42, 26],
}

const digitX = [0, 118, 236]
const digitTop = 6
const boardWidth = 308
const boardHeight = 142

function equationPuzzle(
  id: string,
  level: MatchstickPuzzle["level"],
  digits: [string, string, string],
  operator: "+" | "-",
  moves: StickMove[],
  answer: string,
  boardLabel: string,
): MatchstickPuzzle {
  const slots: MatchstickSlot[] = []
  digits.forEach((segments, index) => {
    for (const segment of "abcdefg") {
      const box = segmentBox[segment]
      slots.push({
        id: `d${index}-${segment}`,
        x: digitX[index] + box[0],
        y: digitTop + box[1],
        w: box[2],
        h: box[3],
        filled: segments.includes(segment),
      })
    }
  })
  slots.push({ id: "op-h", x: 74, y: 70, w: 46, h: 18, filled: true })
  slots.push({
    id: "op-v",
    x: 89,
    y: 46,
    w: 18,
    h: 66,
    filled: operator === "+",
  })
  slots.push({ id: "eq-1", x: 190, y: 50, w: 46, h: 16, filled: true })
  slots.push({ id: "eq-2", x: 190, y: 82, w: 46, h: 16, filled: true })
  return {
    id,
    level,
    instruction:
      moves.length === 1
        ? "1本動かして、正しい式にしてください"
        : "2本動かして、正しい式にしてください",
    answer,
    boardLabel,
    boardWidth,
    boardHeight,
    slots,
    moves,
  }
}

const zero = "abcdef"
const two = "abdeg"
const three = "abcdg"
const five = "acdfg"
const six = "acdefg"
const eight = "abcdefg"
const nine = "abcdfg"

function romanPuzzle(): MatchstickPuzzle {
  const arm = (
    id: string,
    x: number,
    y: number,
    rotate: number,
    origin: string,
  ): MatchstickSlot => ({
    id,
    x,
    y,
    w: 26,
    h: 100,
    filled: true,
    rotate,
    origin,
  })
  return {
    id: "roman",
    level: "チャレンジ",
    instruction: "1本動かして、正しい式にしてください",
    answer: "VII＋IV＝X",
    boardLabel: "VIたすIVはXI",
    boardWidth: 360,
    boardHeight: 280,
    moves: [{ from: "i-xi", to: "i-vii" }],
    slots: [
      arm("v1-a", 16, 8, -28, "center bottom"),
      arm("v1-b", 16, 8, 28, "center bottom"),
      { id: "i-vi", x: 86, y: 12, w: 28, h: 96, filled: true },
      { id: "i-vii", x: 126, y: 12, w: 28, h: 96, filled: false },
      { id: "op-h", x: 168, y: 52, w: 42, h: 18, filled: true },
      { id: "op-v", x: 180, y: 30, w: 18, h: 62, filled: true },
      { id: "i-iv", x: 214, y: 12, w: 28, h: 96, filled: true },
      arm("v2-a", 258, 8, -28, "center bottom"),
      arm("v2-b", 258, 8, 28, "center bottom"),
      { id: "eq-1", x: 24, y: 168, w: 40, h: 20, filled: true },
      { id: "eq-2", x: 24, y: 204, w: 40, h: 20, filled: true },
      arm("x-a", 100, 156, -42, "center"),
      arm("x-b", 100, 156, 42, "center"),
      { id: "i-xi", x: 176, y: 160, w: 28, h: 96, filled: true },
    ],
  }
}

export const matchstickPuzzles: MatchstickPuzzle[] = [
  equationPuzzle(
    "easy-zero-plus",
    "やさしい",
    [eight, three, three],
    "-",
    [{ from: "d0-g", to: "op-v" }],
    "0＋3＝3",
    "8ひく3は3",
  ),
  equationPuzzle(
    "easy-nine-zero",
    "やさしい",
    [nine, six, nine],
    "+",
    [{ from: "d1-g", to: "d1-b" }],
    "9＋0＝9",
    "9たす6は9",
  ),
  equationPuzzle(
    "easy-two-three",
    "やさしい",
    [two, five, eight],
    "+",
    [{ from: "d0-e", to: "d0-c" }],
    "3＋5＝8",
    "2たす5は8",
  ),
  equationPuzzle(
    "easy-zeros",
    "やさしい",
    [zero, zero, nine],
    "+",
    [{ from: "d2-g", to: "d2-e" }],
    "0＋0＝0",
    "0たす0は9",
  ),
  equationPuzzle(
    "normal-five-three",
    "ふつう",
    [five, five, eight],
    "+",
    [{ from: "d1-f", to: "d1-b" }],
    "5＋3＝8",
    "5たす5は8",
  ),
  equationPuzzle(
    "normal-two-six",
    "ふつう",
    [three, six, eight],
    "+",
    [{ from: "d0-c", to: "d0-e" }],
    "2＋6＝8",
    "3たす6は8",
  ),
  equationPuzzle(
    "normal-nine-three",
    "ふつう",
    [nine, five, six],
    "-",
    [{ from: "d1-f", to: "d1-b" }],
    "9−3＝6",
    "9ひく5は6",
  ),
  equationPuzzle(
    "normal-two-five",
    "ふつう",
    [two, three, "abc"],
    "+",
    [{ from: "d1-b", to: "d1-f" }],
    "2＋5＝7",
    "2たす3は7",
  ),
  equationPuzzle(
    "challenge-three-five",
    "チャレンジ",
    [three, eight, five],
    "+",
    [
      { from: "d1-b", to: "d2-b" },
      { from: "d1-e", to: "d2-e" },
    ],
    "3＋5＝8",
    "3たす8は5",
  ),
  romanPuzzle(),
]

export function initialFilled(puzzle: MatchstickPuzzle) {
  return puzzle.slots.filter((slot) => slot.filled).map((slot) => slot.id)
}

export function applyStickMove(
  filled: string[],
  moves: StickMove[],
  from: string,
  to: string,
) {
  const match = moves.find((move) => move.from === from && move.to === to)
  if (!match || !filled.includes(from) || filled.includes(to)) {
    return { filled, moves, accepted: false }
  }
  return {
    filled: [...filled.filter((id) => id !== from), to],
    moves: moves.filter((move) => move !== match),
    accepted: true,
  }
}
