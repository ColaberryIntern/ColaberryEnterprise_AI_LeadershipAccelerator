import React from 'react';
import type { Mega, MegaColumn, MegaLink } from '../navMenus';
import { ChromeLink, Ic } from './chromeParts';

/**
 * One wide header menu, Aleem's `mega()` (kit tools/components.py) as JSX: a tinted lead panel
 * that says what the menu is and links to all of it, then one titled list per column.
 *
 * It opens on hover and on keyboard focus from CSS alone (`.lp-navitem:focus-within > .lp-fly`),
 * so every link in it is real markup that works without JavaScript. Its columns slide in one
 * after another, staggered by `--i`.
 */

const arrow = <Ic name="i-arrow" cls="b-icon b-icon--sm c-mega__go" />;

function Row({ link }: { readonly link: MegaLink }): React.ReactElement {
  return (
    <li>
      <ChromeLink href={link.href}>
        <span>
          {link.label}
          {link.description ? <small>{link.description}</small> : null}
        </span>
        {typeof link.count === 'number' ? <span className="c-mega__n">{link.count}</span> : arrow}
      </ChromeLink>
    </li>
  );
}

function Column({ column, n, cap, moreHref }: {
  readonly column: MegaColumn;
  readonly n: number;
  readonly cap?: number;
  readonly moreHref: string;
}): React.ReactElement {
  const more = cap && column.links.length > cap ? column.links.length - cap : 0;
  const shown = more ? column.links.slice(0, cap) : column.links;
  return (
    <div className="c-mega__col" style={{ '--i': n } as React.CSSProperties}>
      <p className="c-mega__h">
        <span className="c-mega__ic">
          <Ic name={column.icon} cls="b-icon b-icon--sm" />
        </span>
        {column.title}
      </p>
      <ul>
        {shown.map((link) => <Row key={`${link.href}|${link.label}`} link={link} />)}
        {more ? (
          <li>
            <ChromeLink className="c-mega__more" href={moreHref}>
              <span>{more} more</span>
              {arrow}
            </ChromeLink>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export default function MegaMenu({ mega, name }: { readonly mega: Mega; readonly name: string }): React.ReactElement {
  const { lead } = mega;
  return (
    // data-mega names the menu so the static government page can fill its live columns.
    <div className="lp-fly c-mega" data-mega={name}>
      <div className="c-mega__grid">
        <ChromeLink className="c-mega__lead" href={lead.href}>
          <span className="b-feature__icon">
            <Ic name={lead.icon} />
          </span>
          <strong>{lead.title}</strong>
          <span>{lead.text}</span>
          <span className="c-mega__cta">
            {lead.linkLabel}
            <Ic name="i-arrow" cls="b-icon b-icon--sm b-icon--trail" />
          </span>
        </ChromeLink>
        <div className="c-mega__cols">
          {mega.columns.map((column, i) => (
            <Column key={column.title} column={column} n={i + 1} cap={mega.cap} moreHref={lead.href} />
          ))}
        </div>
      </div>
    </div>
  );
}
