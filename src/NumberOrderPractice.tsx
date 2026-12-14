import { useState } from "react"

type Spot = {
  value: number
  left: number
  top: number
  done: boolean
}

const centers: Array<[number, number]> = [
  [18, 14],
  [82, 14],
  [50, 32],
  [18, 50],
  [82, 50],
  [50, 68],
  [18, 86],
  [82, 86],
  [50, 86],
]

const rounds: Array<{ count: number; level: string; slots: number[] }> = [
  { count: 4, level: "やさしい", slots: [0, 1, 6, 7] },
  { count: 4, level: "やさしい", slots: [0, 1, 6, 7] },
  { count: 5, level: "やさしい", slots: [0, 1, 2, 6, 7] },
  { count: 5, level: "やさしい", slots: [0, 1, 2, 6, 7] },
  { count: 6, level: "ふつう", slots: [0, 1, 3, 4, 6, 7] },
  { count: 6, level: "ふつう", slots: [0, 1, 3, 4, 6, 7] },
  { count: 7, level: "ふつう", slots: [0, 1, 2, 3, 4, 6, 7] },
  { count: 7, level: "ふつう", slots: [0, 1, 2, 3, 4, 6, 7] },
  { count: 9, level: "チャレンジ", slots: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
  { count: 9, level: "チャレンジ", slots: [0, 1, 2, 3, 4, 5, 6, 7, 8] },
]

function shuffle<T>(items: T[]): T[] {
  const next = [...items]
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1))
    ;[next[index], next[swap]] = [next[swap], next[index]]
  }
  return next
}

function createSpots(roundIndex: number): Spot[] {
  const round = rounds[roundIndex]
  const values = shuffle(
    Array.from({ length: round.count }, (_, index) => index + 1),
  )
  return round.slots.map((slot, index) => {
    const [left, top] = centers[slot]
    return { value: values[index], left, top, done: false }
  })
}

export default function NumberOrderPractice({ onBack }: { onBack: () => void }) {
  const [roundIndex, setRoundIndex] = useState(0)
  const [spots, setSpots] = useState(() => createSpots(0))
  const [nextNumber, setNextNumber] = useState(1)
  const [notice, setNotice] = useState("")
  const [wrongValue, setWrongValue] = useState<number | null>(null)
  const [solved, setSolved] = useState(false)
  const complete = roundIndex >= rounds.length
  const round = rounds[Math.min(roundIndex, rounds.length - 1)]

  const loadRound = (index: number) => {
    setSpots(createSpots(index))
    setNextNumber(1)
    setNotice("")
    setWrongValue(null)
    setSolved(false)
  }

  const press = (value: number) => {
    if (complete || solved) return
    if (value !== nextNumber) {
      setWrongValue(value)
      setNotice(`次は「${nextNumber}」です。`)
      return
    }
    const finished = nextNumber === round.count
    setSpots((current) =>
      current.map((spot) =>
        spot.value === value ? { ...spot, done: true } : spot,
      ),
    )
    setWrongValue(null)
    setNotice("")
    if (finished) {
      setSolved(true)
      return
    }
    setNextNumber(nextNumber + 1)
  }

  const nextRound = () => {
    const next = roundIndex + 1
    setRoundIndex(next)
    if (next < rounds.length) loadRound(next)
  }

  const restart = () => {
    setRoundIndex(0)
    loadRound(0)
  }

  return (
    <div className="proverb-puzzle-screen">
      <button className="group-play-back" onClick={onBack} type="button">
        遊びを選ぶ画面へ戻る
      </button>
      <p className="group-play-eyebrow">ひとりでゆっくり練習</p>
      <h3>ばらばらの数字</h3>
      <div
        className={`proverb-puzzle-progress ${complete || solved ? "is-complete" : ""}`}
      >
        <strong>
          {complete
            ? "10問完成しました"
            : solved
              ? "正解"
              : `第${roundIndex + 1}問 / 10問・${round.level}`}
        </strong>
        <span>
          {complete
            ? "おつかれさまでした"
            : notice ||
              (solved
                ? "小さい順に押せました"
                : `次は「${nextNumber}」を押してください`)}
        </span>
      </div>
      {!complete && (
        <div aria-label="ばらばらの数字" className="number-order-board" role="group">
          {spots.map((spot) => (
            <button
              aria-label={String(spot.value)}
              className={`number-order-spot${spot.done ? " is-done" : ""}${
                wrongValue === spot.value ? " is-wrong" : ""
              }`}
              disabled={spot.done}
              key={spot.value}
              onClick={() => press(spot.value)}
              style={{ left: `${spot.left}%`, top: `${spot.top}%` }}
              type="button"
            >
              {spot.value}
            </button>
          ))}
        </div>
      )}
      {solved && !complete && (
        <button className="group-play-start" onClick={nextRound} type="button">
          {roundIndex + 1 >= rounds.length ? "結果を見る" : "次の問題"}
        </button>
      )}
      <button className="nine-puzzle-restart" onClick={restart} type="button">
        {complete ? "最初から挑戦する" : "最初からやり直す"}
      </button>
    </div>
  )
}
