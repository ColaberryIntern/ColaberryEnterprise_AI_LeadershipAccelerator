import React from 'react';

/** SC4.2: "Split the Work": what the AI employees do beside what your people keep. Each column is labeled in words. */
export default function SplitTheWork({ aiDo, peopleKeep }: { aiDo: string[]; peopleKeep: string[] }): React.ReactElement {
  return (
    <section aria-label="Split the Work">
      <h2 className="ac-h">Split the Work</h2>
      <div className="ac-split">
        <div className="ac-split-ai">
          <h3><i className="ri-robot-2-line" aria-hidden="true" />AI employees do</h3>
          <ul>{aiDo.map((v) => <li key={v}>{v}</li>)}</ul>
        </div>
        <div className="ac-split-human">
          <h3><i className="ri-user-line" aria-hidden="true" />Your people keep</h3>
          <ul>{peopleKeep.map((v) => <li key={v}>{v}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}
