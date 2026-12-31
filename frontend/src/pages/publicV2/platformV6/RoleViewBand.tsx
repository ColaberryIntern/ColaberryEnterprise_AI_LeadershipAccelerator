import React from 'react';
import { Ic } from '../../../components/publicV2/chrome/chromeParts';
import type { RoleView } from './platformV6Data';

/**
 * One of his "what each role sees" sections (kit tools/components.py `s_role_views`): the
 * numbered label, the title, the lead and two points on one side, the picture on the other.
 * Even-numbered views flip sides (`c-split--flip`), as his page does. The section is named by
 * its label (`aria-label`), as on his page.
 */
export default function RoleViewBand({ view, className, id, flip, children }: {
  readonly view: RoleView;
  readonly className: string;
  readonly id?: string;
  readonly flip: boolean;
  readonly children: React.ReactNode;
}): React.ReactElement {
  return (
    <section className={className} id={id} aria-label={view.label}>
      <div className="b-section__inner">
        <div className={flip ? 'c-split c-split--flip' : 'c-split'}>
          <div>
            <p className="c-label">{view.n} · {view.label}</p>
            <h2 className="c-h2">{view.title}</h2>
            <p className="c-muted">{view.text}</p>
            <ul className="c-feat">
              {view.points.map(([t, d]) => (
                <li key={t}><Ic name="i-ok" /><span><strong>{t}</strong>{d}</span></li>
              ))}
            </ul>
          </div>
          {children}
        </div>
      </div>
    </section>
  );
}
