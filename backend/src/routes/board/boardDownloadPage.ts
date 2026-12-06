/**
 * The SYNAPSE page (CC-20261201-hn2n): the one link to send people. Pure HTML from the manifest's values, with no data.
 * Public, so it names no person, project or repo. Scripts must be separate files (the site blocks inline ones):
 * /api/board/download/synapse.js fills in how many people are live and picks Ctrl or Cmd. It all works without the script.
 * Media links end in "/" on purpose: nginx answers links ending in .mp4, .jpg or .vtt itself, so without it they are a 404.
 * "Live today" lists only what this build does. Anything planned is under "Coming next", with no dates.
 */
export interface PageManifest { version: string; sha256: string; bytes: number }

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const BASE = '/api/board/download';

/**
 * One link bar on all three SYNAPSE pages (CC-20261201-4x3a, Ram 2026-12-03: "quick links to the various SYNAPSE pages").
 * guide.html and staff.html are static files, so they carry a copy of NAV_CSS and pageNav('guide' | 'staff'); the route
 * test fails if a copy drifts from these. Plain colors, not the pages' own variables, so it looks the same on each.
 */
export type SynapsePage = 'download' | 'staff' | 'guide';
export const NAV_CSS = '.snav{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;padding:14px 0 4px}'
  + '.snav a{color:#b4c2e4;text-decoration:none;font:600 14px "Segoe UI",system-ui,Arial,sans-serif;padding:7px 16px;border:1px solid #2a3a70;border-radius:99px}'
  + '.snav a:hover{color:#f1f6ff;border-color:#38e1ff}.snav a[aria-current=page]{color:#050816;background:#38e1ff;border-color:#38e1ff}'
  + '.snav a:focus-visible{outline:3px solid #fff;outline-offset:2px}';
const NAV_LINKS: [SynapsePage, string, string][] = [['download', `${BASE}`, 'Download'], ['staff', `${BASE}/staff/`, 'Staff setup'], ['guide', `${BASE}/guide/`, 'How it works']];
export const pageNav = (current: SynapsePage): string => `<nav class="snav" aria-label="SYNAPSE pages">${NAV_LINKS.map(([k, href, label]) => `<a href="${href}"${k === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

export const CSS = `:root{--bg:#060a18;--card:#0e1630;--line:#22305c;--ink:#eef4ff;--dim:#a9b8dc;--cy:#38e1ff;--vi:#a78bfa;--gr:#4ade80}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:radial-gradient(900px 500px at 80% -10%,#2a1a66 0,transparent 60%),radial-gradient(800px 500px at 0 10%,#06355a 0,transparent 60%),var(--bg);color:var(--ink);font:16px/1.55 "Segoe UI",system-ui,Arial,sans-serif}
.w{max-width:1060px;margin:0 auto;padding:0 18px}a{color:var(--cy)}h1,h2,h3,p{margin:0}section{padding:34px 0}
.hero{position:relative;padding:54px 0 30px;text-align:center}.net{position:absolute;inset:0;width:100%;height:100%;opacity:.5;z-index:-1}
.eye{letter-spacing:.32em;font-size:12px;color:var(--cy);font-weight:700}h1{font-size:clamp(48px,13vw,118px);line-height:1;font-weight:800;letter-spacing:.04em;background:linear-gradient(90deg,var(--cy),#fff 45%,var(--vi));-webkit-background-clip:text;background-clip:text;color:transparent;margin:10px 0}
.tag{font-size:clamp(18px,3vw,26px);font-weight:600}.pitch{max-width:720px;margin:14px auto 24px;color:var(--dim)}
.btn{display:inline-block;padding:15px 28px;border-radius:12px;background:linear-gradient(90deg,var(--cy),var(--vi));color:#050816;font-weight:800;text-decoration:none;font-size:18px;box-shadow:0 0 34px #38e1ff55}.btn:focus-visible,a:focus-visible{outline:3px solid #fff;outline-offset:3px}
.btn.g{background:none;color:var(--ink);border:1px solid var(--line);box-shadow:none;font-size:16px;padding:13px 20px}.row{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}
.livepill{display:inline-flex;gap:8px;align-items:center;margin-top:20px;padding:6px 14px;border:1px solid var(--line);border-radius:99px;background:#0c1a2e;font-weight:600}.livepill[hidden]{display:none}
.dot{width:10px;height:10px;border-radius:50%;background:var(--gr);display:inline-block;animation:pu 1.8s infinite}.dot.c{background:var(--cy);animation:none}@keyframes pu{0%{box-shadow:0 0 0 0 #4ade8088}100%{box-shadow:0 0 0 12px #4ade8000}}
h2{font-size:clamp(24px,4vw,34px);margin-bottom:6px}.sub{color:var(--dim);margin-bottom:20px}
video{width:100%;border-radius:16px;border:1px solid var(--line);background:#000;display:block;aspect-ratio:16/9}
.steps,.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.card{background:linear-gradient(180deg,#111c3e,var(--card));border:1px solid var(--line);border-radius:16px;padding:18px}.card h3{font-size:18px;margin:0 0 6px}.card p,.card li{color:var(--dim);font-size:15px}
.num{display:inline-grid;place-items:center;width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,var(--cy),var(--vi));color:#050816;font-weight:800;margin-right:10px}.sh{display:flex;align-items:center;margin-bottom:10px;font-weight:700;font-size:18px}
.mock{background:#1e1e1e;border:1px solid #3a3a3a;border-radius:10px;padding:10px;margin:0 0 12px;font:13px/1.45 "Segoe UI",system-ui,sans-serif;color:#ddd;min-height:116px}.mock .in{background:#2b2b2b;border:1px solid #0e7fd4;border-radius:4px;padding:5px 8px;margin:4px 0}.mock .hit{background:#04395e;border-radius:4px;padding:5px 8px;color:#fff}.mock .b{display:inline-block;background:#0e7fd4;color:#fff;border-radius:4px;padding:4px 10px;margin-top:6px;font-weight:600}.mock .o{color:#f0a35e;font-size:11px;font-weight:700}.mock .p{display:flex;gap:8px;align-items:center;margin:5px 0}.mock small{color:#9a9a9a}.code{letter-spacing:.5em;font-size:20px;text-align:center}
kbd{background:#1b274d;border:1px solid #3b4d86;border-bottom-width:2px;border-radius:5px;padding:1px 6px;font:600 13px Consolas,monospace;color:#fff}
.chip{font-size:11px;font-weight:800;letter-spacing:.08em;border-radius:99px;padding:3px 10px;display:inline-block;margin-bottom:8px}.now{background:#0f3d2a;color:#86efac}.next{background:#33235f;color:#d4c4ff}
.flow{width:100%;height:auto;display:block}.flow text{fill:#eef4ff;font:600 15px "Segoe UI",Arial,sans-serif}.flow .s{fill:#a9b8dc;font-weight:400;font-size:12.5px}.flow .ln{stroke:var(--cy);stroke-width:2;stroke-dasharray:6 8;fill:none;animation:fl 1.4s linear infinite}@keyframes fl{to{stroke-dashoffset:-28}}.fw{overflow-x:auto}.fw svg{min-width:560px}
details{border-top:1px solid var(--line);padding:12px 0}summary{cursor:pointer;font-weight:600}details p{color:var(--dim);margin-top:6px}.small{font-size:12px;color:var(--dim);word-break:break-all}
@media (prefers-reduced-motion:reduce){*{animation:none!important;scroll-behavior:auto!important}}`;

const NET = `<svg class="net" viewBox="0 0 1000 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g stroke="#38e1ff" stroke-opacity=".35" fill="none"><path d="M60 90 220 210 400 60 610 150 800 50 950 190M220 210 330 340 610 150 760 320 950 190M60 90 130 320 330 340 760 320"/></g>${[[60, 90], [220, 210], [400, 60], [610, 150], [800, 50], [950, 190], [330, 340], [760, 320], [130, 320]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="5" fill="${i % 2 ? '#a78bfa' : '#38e1ff'}"><animate attributeName="r" values="4;9;4" dur="${2 + (i % 4) * 0.6}s" repeatCount="indefinite"/></circle>`).join('')}</svg>`;

const box = (x: number, y: number, t: string, a: string, b: string, c: string) =>
  `<rect x="${x}" y="${y}" width="240" height="96" rx="14" fill="#101b3d" stroke="${c}"/><text x="${x + 120}" y="${y + 32}" text-anchor="middle">${t}</text><text class="s" x="${x + 120}" y="${y + 56}" text-anchor="middle">${a}</text><text class="s" x="${x + 120}" y="${y + 76}" text-anchor="middle">${b}</text>`;
const FLOW = `<div class="fw"><svg class="flow" viewBox="0 0 900 270" role="img" aria-label="SYNAPSE runs in VS Code on your computer. It connects to Enterprise for stories, requests and live status. Git and GitHub handle your repos, and Claude Code runs in your VS Code.">
<path class="ln" d="M270 135H330M570 110C620 110 610 60 660 60M570 160C620 160 610 210 660 210"/>
${box(30, 87, 'Your computer', 'your files, Claude Code tabs', 'and repo copies', '#4ade80')}${box(330, 87, 'SYNAPSE in VS Code', 'one panel that brings', 'it all together', '#38e1ff')}${box(660, 12, 'Enterprise', 'sign-in, stories, requests', 'and who is live', '#a78bfa')}${box(660, 162, 'GitHub', 'your linked repos, opened with', 'your own GitHub sign-in', '#a78bfa')}</svg></div>`;

export const step = (n: number, title: string, mock: string, text: string) =>
  `<div class="card"><div class="sh"><span class="num">${n}</span>${title}</div><div class="mock" aria-hidden="true">${mock}</div><p>${text}</p></div>`;
const card = (chip: 'now' | 'next', title: string, text: string) =>
  `<div class="card"><span class="chip ${chip}">${chip === 'now' ? 'LIVE TODAY' : 'COMING NEXT'}</span><h3>${title}</h3><p>${text}</p></div>`;

export function downloadPage(m: PageManifest, media = true): string {
  const v = esc(m.version), kb = Math.round(m.bytes / 1024), file = `${BASE}/tab-board-intern.vsix`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNAPSE | Plug in. Build together.</title>
<meta name="description" content="Your AI tabs, your stories and your team, connected in VS Code."><style>${CSS}${NAV_CSS}</style></head><body><div class="w">${pageNav('download')}</div><main>
<header class="hero">${NET}<div class="w"><p class="eye">COLABERRY</p><h1>SYNAPSE</h1><p class="tag">One builder is a spark. Connected, we&#39;re a mind.</p>
<p class="pitch">Your AI builds in VS Code. Your work lives in Enterprise. Your team is building right beside you. SYNAPSE connects all three in one panel, so you always know what is next, who is building now, and how to jump in.</p>
<div class="row"><a class="btn" href="${file}" download>Download SYNAPSE</a><a class="btn g" href="#start">See the steps</a></div>
<p><span class="livepill" id="live" role="status" hidden><span class="dot"></span><span id="livetext"></span></span></p></div></header>
<div class="w">
${media ? `<section id="watch"><h2>Watch it first</h2><p class="sub">A quick tour and the install steps.</p><video controls preload="metadata" playsinline poster="${BASE}/poster.jpg/"><source src="${BASE}/synapse.mp4/" type="video/mp4"><track kind="captions" src="${BASE}/captions.vtt/" srclang="en" label="English" default></video></section>` : ''}
<section id="start"><h2>Get plugged in</h2><p class="sub">Do these in order. You need a computer, the email on your Enterprise account, and your own Claude account with Claude Code access.</p><div class="steps">
${step(1, 'Get the basics', '<div class="p"><span class="dot c"></span>VS Code 1.94 or newer</div><div class="p"><span class="dot c"></span>Claude Code extension, signed in</div><div class="p"><span class="dot c"></span>Git</div>', 'Install <a href="https://code.visualstudio.com/download" target="_blank" rel="noopener">VS Code</a>, the <a href="https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code" target="_blank" rel="noopener">Claude Code extension</a> and <a href="https://git-scm.com/downloads" target="_blank" rel="noopener">Git</a>. Skip any you already have. Open Claude Code and sign in, then restart VS Code.')}
${step(2, 'Download SYNAPSE', `<div class="hit">tab-board-intern.vsix</div><small>Version ${v}, ${kb} KB</small>`, `<a href="${file}" download>Download the file</a> and keep it as it is. Don&#39;t unzip or double-click it. The file is still called &quot;tab-board&quot;. That is SYNAPSE.`)}
${step(3, 'Install it in VS Code', '<div class="in">&gt;install from vsix</div><div class="hit">Extensions: Install from VSIX...</div>', 'Press <kbd data-cmd>Ctrl+Shift+P</kbd> (on a Mac, <kbd>Cmd+Shift+P</kbd>). Type <b>Install from VSIX</b>, choose it, then pick the file you downloaded. Reload VS Code if it asks. Keys do nothing? Open the <b>View</b> menu and choose <b>Command Palette</b>. Already have Tab Board? Do the same. It updates your copy.')}
${step(4, 'Sign in and go live', '<small>Sign in to Enterprise (2 of 2)</small><div class="in code">••••••</div><span class="b">Sign in</span>', 'Click the <b>SYNAPSE</b> icon in the left bar, open <b>Enterprise</b> and press <b>Sign in</b> once. Use the email you enrolled with, which may be a personal address. Then type the newest 6-digit code we email you. <b>You are live.</b>')}
${step(5, 'Open your repo', '<div class="o">MY REPOS</div><div class="hit">your-project</div><span class="b">Open my repo</span>', 'In <b>Enterprise</b>, press <b>Open my repo</b>, choose a folder, and sign in to GitHub if VS Code asks. Open the copy when it is ready. No repo listed, or no access? Ask Ali or Kes. You can do the next step while you wait.')}
${step(6, 'Start your first story', '<div class="o">YOUR TURN</div><div>Your next story</div><span class="b">Start in Claude Code</span>', 'Find the story marked <b>Your turn</b> and press <b>Start in Claude Code</b>. If no story is there yet, ask Ali or Kes to link your project.')}
</div></section>
<section id="live-team"><h2>Build together, live</h2><p class="sub">Once you are signed in, SYNAPSE checks in about every 30 seconds. Everyone who is live shows up in the panel.</p><div class="grid">
<div class="card"><div class="mock" role="img" aria-label="An example of the live team list"><div class="o">LIVE NOW (example)</div><div class="p"><span class="dot"></span><b>Builder One</b> <small>Agent builder, active</small></div><div class="p"><span class="dot"></span><b>Builder Two</b> <small>Gov builder, active</small></div><div class="p"><span class="dot c"></span><b>Builder Three</b> <small>Team, connected</small></div></div><p>Green means they are active in VS Code now or were in the last few minutes. Blue means connected.</p></div>
<div class="card"><h3>What other people can see</h3><p>Your name, your role, and whether you are active or connected. Ali and the other approvers also see who is offline and when they were last online. Live status never shares your files, code, prompts or chats. Sign out at any time to stop showing as live.</p></div></div></section>
<section id="connect"><h2>Connect your tools</h2><p class="sub">Signed in with a @colaberry.com email? Use your email and Basecamp right from SYNAPSE, through your own Claude account. You sign in on your side, and SYNAPSE never sees them.</p><div class="steps">
${step(1, 'Same Claude account', '<div class="p"><span class="dot c"></span>claude.ai</div><div class="p"><span class="dot c"></span>Claude Code in VS Code</div>', 'Sign in to Claude Code with the same Claude account you use on claude.ai.')}
${step(2, 'Turn on Gmail', '<div class="hit">Customize &gt; Connectors</div><span class="b">Gmail: Connect</span>', 'On claude.ai, open <b>Customize</b>, then <b>Connectors</b>. Connect Gmail with your Colaberry Google account.')}
${step(3, 'Turn on Basecamp', '<div class="hit">Customize &gt; Plugins</div><div class="in">Basecamp by 37signals</div><span class="b">Add</span> <span class="b">Connect</span> <small>read only</small>', 'On claude.ai, open <b>Customize</b>, then <b>Plugins</b>. Find <b>Basecamp</b> by 37signals and press <b>Add</b>. In its Connectors section, press <b>Connect</b>, sign in and choose <b>read only</b>. Then reload VS Code.')}
${step(4, 'Press a button', '<div class="o">CONNECT YOUR TOOLS</div><span class="b">Check my email</span> <span class="b">My Basecamp to-dos</span>', 'In <b>Enterprise</b>, press <b>Check my email</b> or <b>My Basecamp to-dos</b>. Both are read only. Gmail needs a Pro, Max, Ultra, Team or Enterprise plan; on Team and Enterprise, an owner must turn it on first. If a connector is missing, Claude will tell you which.')}
</div></section>
<section id="what"><h2>What it does, and where it is going</h2><p class="sub">You are not just using SYNAPSE. The work you do helps shape what comes next.</p><div class="grid">
${card('now', 'Every AI tab in one place', 'See which Claude Code tabs need you, which are working and which are done. Jump to any of them in one click.')}
${card('now', 'Your next move', 'Your Enterprise stories, with your next one marked and ready to start in Claude Code.')}
${card('now', 'Live team', 'See who is active and who is connected, right in your panel.')}
${card('now', 'Ask and track', 'Agent builders can ask for a tool or a change, then follow it from request to decision.')}
${card('now', 'Brief me', 'Get a quick summary of any Claude Code tab: where it is and what it needs.')}
${card('now', 'Your repos, connected', 'Open a repo linked to your account. GitHub checks your access.')}
${card('next', 'A shared skill library', 'See the skills, commands and prompts you have, and share the ones you choose.')}
${card('next', 'Skills that level everyone up', 'When one of us builds something great, it can be reviewed and shared, so others can add it to their own computer.')}
</div></section>
<section id="how"><h2>How it all connects</h2><p class="sub">SYNAPSE runs on your computer. These are the systems it works with.</p>${FLOW}
<p class="sub" style="margin-top:14px">Your files and repo copies stay on your computer unless you share them, such as by pushing to GitHub. Claude Code sends what it needs to your Claude service. SYNAPSE sends Enterprise your sign-in, your live status, and what you choose to submit, such as requests and answers.</p></section>
<section id="help"><h2>Stuck? Start here</h2>
<details><summary>I did not get a code</summary><p>Check spam, and make sure you used the email on your Enterprise account. You can get up to 3 codes in 10 minutes, and only the newest one works. If nothing arrives, ask Ali or Kes to check that your account is linked.</p></details>
<details><summary>Ctrl+Shift+P does nothing, or VS Code closes</summary><p>Open the <b>View</b> menu at the top of VS Code and choose <b>Command Palette</b>: it is the same box. Then type <b>Install from VSIX</b>. If VS Code closed, you probably opened the file itself: install it from inside VS Code instead.</p></details>
<details><summary>I cannot find the SYNAPSE icon</summary><p>Press <kbd data-cmd>Ctrl+Shift+P</kbd>, choose <b>Developer: Reload Window</b>, then look in the left bar. You can also run <b>SYNAPSE: Show</b>.</p></details>
<details><summary>It says my email is not linked, or I have no stories</summary><p>Ask Ali or Kes to add you to your agent domain or gov contract. Then press <b>Refresh</b> in the Enterprise tab.</p></details>
<details><summary>My repo will not open</summary><p>Make sure Git is installed, then restart VS Code. If GitHub says it cannot find the repo, the GitHub account you used may not have access. Accept any GitHub invitation you received, or ask Ali or Kes.</p></details>
<details><summary>Someone I know is missing from the live list</summary><p>They need this version, a sign-in, and VS Code open. It can take about 30 seconds for someone to appear, and up to 2 minutes for them to drop off after they close VS Code.</p></details>
</section>
<p class="sub" style="text-align:center">Want the whole process on one page? <a href="${BASE}/guide/">See how SYNAPSE works</a>.</p>
<p class="sub" style="text-align:center">On the Colaberry staff? <a href="${BASE}/staff/">Start with the staff setup</a>.</p>
<section style="text-align:center"><h2>Plug in. Build together.</h2><p class="sub">Your spot in the network is ready.</p><a class="btn" href="${file}" download>Download SYNAPSE</a>
<p class="small" style="margin-top:22px">Version ${v}. To check your download, compare its SHA-256: ${esc(m.sha256)}</p></section>
</div></main><script src="${BASE}/synapse.js" defer></script></body></html>`;
}
