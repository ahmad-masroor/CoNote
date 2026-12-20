import { useState } from 'react';
import type { QuizQuestion } from './studyTools';

export default function StudyQuiz({ questions }: { questions: QuizQuestion[] }) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const done = index >= questions.length;

  if (!questions.length) return <p className="study-empty">A quiz needs at least two cards with different answers.</p>;
  if (done) return <div className="study-review">
    <p role="status">You answered {score} of {questions.length} correctly.</p>
    <div className="duplicate-actions">
      <button type="button" className="btn dark" onClick={() => { setIndex(0); setPicked(null); setScore(0); }}>Start again</button>
    </div>
  </div>;

  const question = questions[index];
  return <div className="study-review">
    <p className="study-progress">Question {index + 1} of {questions.length}</p>
    <fieldset className="quiz-options">
      <legend>{question.question}</legend>
      {question.options.map((option, i) => <label key={option} className={picked === null ? '' : i === question.correct ? 'right' : i === picked ? 'wrong' : ''}>
        <input type="radio" name={`quiz-${index}`} disabled={picked !== null} checked={picked === i}
          onChange={() => { setPicked(i); if (i === question.correct) setScore(value => value + 1); }} />
        <span>{option}</span>
      </label>)}
    </fieldset>
    <p role="status">{picked === null ? 'Choose an answer.' : picked === question.correct ? 'Correct.' : `Not quite. The answer is option ${question.correct + 1}.`}</p>
    <div className="duplicate-actions">
      <button type="button" className="btn dark" disabled={picked === null} onClick={() => { setIndex(index + 1); setPicked(null); }}>
        {index === questions.length - 1 ? 'See score' : 'Next question'}
      </button>
    </div>
  </div>;
}
