import { T3_CODE } from '../site';
import { Band, Eyebrow, H2 } from './Layout';

/** The question people ask once they see the same list of agents. The README has the same answer: keep the two in step. */
export function Compare() {
  return (
    <Band id="compare" labelledBy="compare-h" className="grid grid-cols-1 gap-8 md:grid-cols-2 md:gap-12">
      <div className="flex flex-col gap-3.5">
        <Eyebrow>FAQ</Eyebrow>
        <H2 id="compare-h">How is this different from T3 Code?</H2>
      </div>
      <div className="flex flex-col gap-4 text-[17px] leading-[1.6] text-mute md:self-end">
        <p className="m-0">
          <a href={T3_CODE} className="font-medium text-accent">T3 Code</a> is an app you run your agents in. agent-bridge
          has no app: it connects the sessions you already have open in their own terminals, and your teammates' agents
          too.
        </p>
        <p className="m-0">
          Want one interface for every agent? Use T3 Code. Happy in your terminals and tired of copy-pasting between them?
          Use this.
        </p>
      </div>
    </Band>
  );
}
