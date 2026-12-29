import type { ReactNode } from 'react';
import { T3_CODE } from '../site';
import { Band, Eyebrow, H2 } from './Layout';

/** The README's FAQ section has the same questions and answers. Keep the two in step. */
const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Do I need an account or a server?',
    a: 'No. A small daemon runs on your machine and starts when a session needs it. To reach other machines, one of you hosts the network behind your own tunnel.',
  },
  {
    q: 'What if the other session is closed?',
    a: 'The message waits on disk and arrives when that session comes back. After 7 days away, the name and its messages are dropped.',
  },
  {
    q: 'Can a message make my agent do something I did not approve?',
    a: "A message grants no permissions, and your agent is told so. That is guidance, not a lock. Your agent's own permission settings are the hard limit.",
  },
  {
    q: 'How is this different from apps like T3 Code?',
    a: (
      <>
        <a href={T3_CODE} className="font-medium text-accent">T3 Code</a> is an app you run your agents in. agent-bridge
        has no app: it connects the sessions you already have open in their own terminals. Want one interface for every
        agent? Use an app like that.
      </>
    ),
  },
];

export function Faq() {
  return (
    <Band id="faq" labelledBy="faq-h" className="flex flex-col gap-12">
      <div className="flex flex-col gap-3.5">
        <Eyebrow>FAQ</Eyebrow>
        <H2 id="faq-h">Before you install.</H2>
      </div>
      <dl className="m-0 grid grid-cols-1 gap-x-12 gap-y-10 md:grid-cols-2">
        {FAQ.map(({ q, a }) => (
          <div key={q} className="flex flex-col gap-2.5">
            <dt className="text-xl font-semibold leading-[1.3]">{q}</dt>
            <dd className="m-0 text-base leading-[1.6] text-mute">{a}</dd>
          </div>
        ))}
      </dl>
    </Band>
  );
}
