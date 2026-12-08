import { useState } from "react"
import {
  applyStickMove,
  initialFilled,
  matchstickPuzzles,
  type StickMove,
} from "./matchstickPuzzles"

export default function MatchstickPractice({ onBack }: { onBack: () => void }) {
  const [questionIndex, setQuestionIndex] = useState(0)
  const [filled, setFilled] = useState(() => initialFilled(matchstickPuzzles[0]))
  const [moves, setMoves] = useState<StickMove[]>(matchstickPuzzles[0].moves)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [solved, setSolved] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [mistakes, setMistakes] = useState(0)
  const complete = questionIndex >= matchstickPuzzles.length
  const puzzle = matchstickPuzzles[Math.min(questionIndex, matchstickPuzzles.length - 1)]
  const filledSet = new Set(filled)

  const loadPuzzle = (index: number) => {
    const next = matchstickPuzzles[index]
    setFilled(initialFilled(next))
    setMoves(next.moves)
    setSelectedId(null)
    setNotice("")
    setSolved(false)
    setRevealed(false)
    setMistakes(0)
  }

  const chooseSlot = (id: string) => {
    if (complete || solved) return
    if (filledSet.has(id)) {
      setSelectedId(id === selectedId ? null : id)
      setNotice("")
      return
    }
    if (!selectedId) return
    const result = applyStickMove(filled, moves, selectedId, id)
    setSelectedId(null)
    if (!result.accepted) {
      setMistakes((count) => count + 1)
      setNotice("もう一度考えてみましょう。")
      return
    }
    setFilled(result.filled)
    setMoves(result.moves)
    if (result.moves.length === 0) {
      setSolved(true)
      setNotice(puzzle.answer)
      return
    }
    setNotice("その棒で合っています。もう1本です。")
  }

  const showAnswer = () => {
    let nextFilled = filled
    let nextMoves = moves
    for (const move of moves) {
      const result = applyStickMove(nextFilled, nextMoves, move.from, move.to)
      if (!result.accepted) continue
      nextFilled = result.filled
      nextMoves = result.moves
    }
    setFilled(nextFilled)
    setMoves(nextMoves)
    setSelectedId(null)
    setSolved(true)
    setRevealed(true)
    setNotice(puzzle.answer)
  }

  const nextQuestion = () => {
    const next = questionIndex + 1
    setQuestionIndex(next)
    if (next < matchstickPuzzles.length) loadPuzzle(next)
  }

  const restart = () => {
    setQuestionIndex(0)
    loadPuzzle(0)
  }

  return (
    <div className="proverb-puzzle-screen">
      <button className="group-play-back" onClick={onBack} type="button">
        遊びを選ぶ画面へ戻る
      </button>
      <p className="group-play-eyebrow">ひとりでゆっくり練習</p>
      <h3>マッチ棒パズル</h3>
      <div
        className={`proverb-puzzle-progress ${complete || solved ? "is-complete" : ""}`}
      >
        <strong>
          {complete
            ? "10問完成しました"
            : solved
              ? revealed
                ? "回答"
                : "正解"
              : `第${questionIndex + 1}問 / 10問・${puzzle.level}`}
        </strong>
        <span>
          {complete
            ? "おつかれさまでした"
            : notice || puzzle.instruction}
        </span>
      </div>
      {!complete && (
        <div
          aria-label={puzzle.boardLabel}
          className="matchstick-board"
          role="group"
          style={{
            aspectRatio: `${puzzle.boardWidth} / ${puzzle.boardHeight}`,
          }}
        >
          {puzzle.slots.map((slot) => {
            const isFilled = filledSet.has(slot.id)
            const isSelected = selectedId === slot.id
            const isMoved =
              revealed &&
              isFilled &&
              puzzle.moves.some((move) => move.to === slot.id)
            return (
              <button
                aria-pressed={isSelected}
                className={`matchstick-stick ${isFilled ? "is-filled" : "is-empty"}${isSelected ? " is-selected" : ""}${isMoved ? " is-moved" : ""}`}
                disabled={solved}
                key={slot.id}
                onClick={() => chooseSlot(slot.id)}
                style={{
                  left: `${(slot.x / puzzle.boardWidth) * 100}%`,
                  top: `${(slot.y / puzzle.boardHeight) * 100}%`,
                  width: `${(slot.w / puzzle.boardWidth) * 100}%`,
                  height: `${(slot.h / puzzle.boardHeight) * 100}%`,
                  transform: slot.rotate ? `rotate(${slot.rotate}deg)` : undefined,
                  transformOrigin: slot.origin,
                }}
                type="button"
              />
            )
          })}
        </div>
      )}
      {selectedId && !solved && !complete && (
        <button
          className="nine-puzzle-cancel"
          onClick={() => setSelectedId(null)}
          type="button"
        >
          選び直す
        </button>
      )}
      {mistakes >= 5 && !solved && !complete && (
        <button
          className="nine-puzzle-cancel"
          onClick={showAnswer}
          style={{ marginTop: 12 }}
          type="button"
        >
          回答を見る
        </button>
      )}
      {solved && !complete && (
        <button className="group-play-start" onClick={nextQuestion} type="button">
          {questionIndex + 1 >= matchstickPuzzles.length ? "結果を見る" : "次の問題"}
        </button>
      )}
      <button className="nine-puzzle-restart" onClick={restart} type="button">
        {complete ? "最初から挑戦する" : "最初からやり直す"}
      </button>
    </div>
  )
}
