/**
 * The SYNAPSE School download page (SE3.1, CC-20261205-sch1): GET /api/board/download/school. Pure HTML from the school
 * manifest's values, with no data and no script. Public, so it names no person, price or cohort. It reuses the SYNAPSE
 * page's styles and step cards (boardDownloadPage.ts). Links that the page serves end in "/" (nginx answers some
 * extensions itself; see boardDownloadPage.ts). Who can sign in is decided by the server (paid, comped or staff), so the
 * page says so plainly and never promises access.
 */
import { CSS, esc, step, type PageManifest } from './boardDownloadPage';

const BASE = '/api/board/download';

export function schoolDownloadPage(m: PageManifest): string {
  const v = esc(m.version), kb = Math.round(m.bytes / 1024), file = `${BASE}/tab-board-school.vsix/`;
  const win = `${BASE}/install-windows.ps1/`, mac = `${BASE}/install-mac.sh/`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNAPSE School | Learn and build in VS Code</title>
<meta name="description" content="Your Accelerator course, project and classmates, inside VS Code."><style>${CSS}</style></head><body><main>
<header class="hero"><div class="w"><p class="eye">COLABERRY</p><h1>SYNAPSE</h1><p class="tag">School edition</p>
<p class="pitch">Your Accelerator course, your project and your classmates, in one panel inside VS Code. Watch, quiz, build with Claude Code and ask for help, without switching windows.</p>
<div class="row"><a class="btn" href="${file}" download>Download SYNAPSE School</a><a class="btn g" href="#start">See the steps</a></div></div></header>
<div class="w">
<section id="who"><h2>Who it is for</h2><p class="sub">Students in the Forward Deployed AI Engineer Accelerator with paid or comped access. You sign in with the same email you use on the portal. Without paid or comped access you cannot sign in yet; the panel shows how to enroll.</p></section>
<section id="start"><h2>Get set up</h2><p class="sub">Pick one way. The starter installs what is missing and skips what you already have.</p><div class="steps">
${step(1, 'Run the starter (easiest)', '<div class="p"><span class="dot c"></span>VS Code, Git, Node</div><div class="p"><span class="dot c"></span>Claude Code</div><div class="p"><span class="dot c"></span>SYNAPSE School</div>', `Windows: download <a href="${win}" download>install-windows.ps1</a>, then in PowerShell run <kbd>powershell -ExecutionPolicy Bypass -File install-windows.ps1</kbd>. Mac: download <a href="${mac}" download>install-mac.sh</a>, then run <kbd>bash install-mac.sh</kbd>. Open the file first if you want to see what it does. Add <kbd>-DryRun</kbd> (Windows) or <kbd>--dry-run</kbd> (Mac) to check without changing anything.`)}
${step(2, 'Or install it yourself', `<div class="hit">tab-board-school.vsix</div><small>Version ${v}, ${kb} KB</small>`, `Install <a href="https://code.visualstudio.com/download" target="_blank" rel="noopener">VS Code</a>, then <a href="${file}" download>download SYNAPSE School</a>. In VS Code press <kbd>Ctrl+Shift+P</kbd> (Mac: <kbd>Cmd+Shift+P</kbd>), choose <b>Extensions: Install from VSIX...</b> and pick the file. Don&#39;t unzip it. The file is called &quot;tab-board&quot;: that is SYNAPSE.`)}
${step(3, 'Sign in like the portal', '<small>Sign in to SYNAPSE</small><div class="in">you@example.com</div><span class="b">Email me a sign-in link</span>', 'Click the <b>SYNAPSE</b> icon in the left bar and type the email you use on the portal. We email you the same sign-in link the website sends: open it on this computer and press <b>Open in VS Code</b>. You stay signed in on this computer.')}
${step(4, 'Follow Setup, then Up next', '<div class="o">SETUP</div><div class="p"><span class="dot"></span>VS Code, Node, Git, Claude Code</div><div class="o">UP NEXT</div><div>Your next lesson</div>', 'Setup checks your computer and says how to fix anything missing. Then <b>Up next</b> shows your next lesson, and <b>Work it in Claude</b> opens it in a Claude Code tab.')}
</div></section>
<section id="what"><h2>What is inside</h2><div class="grid">
<div class="card"><h3>Up next and your course</h3><p>Your next lesson, quiz or build step, and the whole course week by week.</p></div>
<div class="card"><h3>Library</h3><p>Skills and prompts, each marked <b>Skill</b> or <b>Prompt</b>, with a filter for each. Install a skill in one click.</p></div>
<div class="card"><h3>Connect</h3><p>The Colaberry Virtual School: how many people are online now, your batch, staff, and AI support (Reese, Dara and Maya) that is always on. Rooms are grouped by Support, My batch, Practice, Events and Community.</p></div>
<div class="card"><h3>Career</h3><p>Interview practice and your interview list, next to your work.</p></div>
</div><p class="sub" style="margin-top:14px">Already have SYNAPSE School? It offers each new version by itself. To update now, install the new file the same way.</p></section>
<section id="help"><h2>Stuck?</h2>
<details><summary>It says my access has ended</summary><p>SYNAPSE School is for paid or comped students. If you think that is wrong, ask your instructor or write to support from the portal.</p></details>
<details><summary>I did not get the sign-in email</summary><p>Check spam, and use the email on your portal account. Only the newest link works. If VS Code does not open from the link, type the code shown on that page into SYNAPSE.</p></details>
<details><summary>The starter stopped with an error</summary><p>It says which step failed. Fix that one, then run it again: it skips what is already done.</p></details>
</section>
<section style="text-align:center"><a class="btn" href="${file}" download>Download SYNAPSE School</a>
<p class="small" style="margin-top:22px">Version ${v}. To check your download, compare its SHA-256: ${esc(m.sha256)}</p></section>
</div></main></body></html>`;
}
