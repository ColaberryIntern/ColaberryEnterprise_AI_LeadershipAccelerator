# CC-20261109-k2w7 — the demo route's own nginx location, and the header nobody was looking at

Date: 2026-12-03
Branch: `workstream/demo-csp-nginx`, off `origin/main` `0acddc70b`
PR: #4685
Follows: #4680 (merged `0acddc70b`, deployed and production-verified the same day)
Approved by Ali: 2026-12-03, as a separate PR, because it edits production web-server config
for an unauthenticated public route.

## What this fixes, and what #4680 had already established

The public demo route sent **two** `Content-Security-Policy` headers. A browser given two
enforces the intersection, which reduced `frame-ancestors` to `'self'` and **broke the published
case-study embed in production**. Live breakage, not a latent risk.

#4680 established that the duplicate was never Helmet's (`res.set` replaces, so Helmet's header
never survived the handler) and that the second header came from nginx's server-level
`security-headers.conf` include, which `add_header ... always` appends. It shipped the corrected
comment plus a ratchet asserting no such `location` existed. This PR is what that ratchet was
built to force.

## Counting headers on the live route changed the fix three times

Reading the config would have produced a fix that did not work. These came from
`curl -s -D -` against the live route, with `x-robots-tag count=1` as the control that makes the
2s meaningful.

### 1. An empty location block would have changed nothing, and looked like a fix

`nginx.conf`'s own server-level comment states the rule: nginx drops inherited `add_header`
directives **only in a block that declares at least one of its own**. A `location` with no
`add_header` inherits every server-level header, including the CSP this change exists to stop.

**This is the dangerous case, because #4680's ratchet would have gone green on it.** The new block
therefore declares its own header set, and a test pins that it has at least one. Someone tidying
"redundant" headers out of that block would otherwise silently restore the bug while every other
test stayed green.

### 2. `X-Frame-Options` blocks the embed by itself, and one copy is Helmet's

Measured: `x-frame-options count=2`, both `SAMEORIGIN`. Helmet sets one; this route never set that
header, so `res.set` never displaced it; nginx added the other. SAMEORIGIN forbids cross-origin
framing independently of CSP.

**So fixing only the CSP would have left the embed broken**, with the cause in a header nobody had
been looking at. A spec-compliant browser ignores XFO when `frame-ancestors` is present, but
shipping two contradicting headers and relying on that is a bet, not a fix. nginx's copy goes with
the include; Helmet's needs `res.removeHeader`, because `res.set` can overwrite a header but not
unset one, and no XFO value means "defer to CSP".

### 3. nginx was overriding the route's stricter `Referrer-Policy`

Measured: `referrer-policy count=2`, `no-referrer` then `strict-origin-when-cross-origin`. The last
valid value wins, so **the weaker one was in force** and the page leaked a referrer the route had
asked it not to. The new block omits it and lets the route's value stand.

`Permissions-Policy` is tightened to `()` rather than copied as `(self)`. The `(self)` values exist
for the Hire candidate studio's `getUserMedia`; a public demo page has no business asking a
stranger for a camera.

## Mutation testing, and a false pass I had to catch

Five mutations, each now carrying a diff proof, because the first attempt produced a **false pass**:
a `perl` pattern ending in `{\n` silently failed to match, since the working tree is CRLF and the
real bytes are `{\r\n`. The mutation never applied and the suite went green, which I nearly read as
"the guard is weak". **The same line-ending trap produced the four unrelated local test failures
noted in #4680's session note**, so it caught me twice in one day, once in the code under test and
once in my own harness.

| Mutation | Proof it applied | Result |
|---|---|---|
| Strip the block's `add_header`s | `add_header` 28 to 24 | 2 fail: inheritance guard + its control |
| Add `include security-headers.conf` to the block | `1 insertion` | 1 fail, the right one |
| Drop `res.removeHeader('X-Frame-Options')` | `0 1` | 1 fail, the right one |
| Delete the whole location block | `0 16` | 6 fail, including the proxy_pass guard |
| Put `X-Frame-Options` back in the block | `1 0` | 1 fail, the right one |

15 tests. Two are controls that exist to stop the suite passing vacuously: one proves Helmet really
is mounted, so the XFO removal removed something real; one proves the block keeps its
non-conflicting headers, so the "omits" assertions cannot pass against an empty string.

## nginx syntax validation, and the bounded claim it supports

Validated in a **throwaway container** from the real image, on the live docker network, with the
candidate mounted at the path it actually ships to. Nothing in production was modified and no
running container was reloaded.

The first attempt was invalid **and its own control said so**: the script picked
`aiflotation.conf` (first alphabetically) instead of `default.conf`, and the unmodified-image
control also failed, which voids any candidate result. Fixed, the outcome is:

- baseline (unmodified) fails only on `host not found in upstream "host.docker.internal"`, a harness
  artifact, since the real compose supplies `extra_hosts` a throwaway container lacks
- **the candidate fails identically**, same error and line, so it introduces no new parse error
- a planted syntax error in the new block **is** caught, reported before the upstream stage

The honest claim is therefore bounded: no new parse error, and a syntax error here would have been
caught. Full syntax validation happens when the container builds, where an invalid config fails the
deploy loudly.

## Verification is live, and no unit test can do it

nginx is not in this process, so **no test in this repo can observe an appended header**. That is
exactly why the duplicate survived. The tests pin the config's shape; the behavior needs the running
edge.

Expected after deploy:

```
content-security-policy        count=1    <- was 2
x-frame-options                count=0    <- was 2
referrer-policy                count=1    <- was 2, and the survivor MUST be no-referrer
strict-transport-security      count=1
x-robots-tag                   count=1    <- control, unchanged throughout
```

Plus the route still answering rather than 502ing, a real demo token still rendering, and **a
case-study page actually framing a running demo**. That last is the acceptance test and it has
never been observed working.

**Rollback:** `git revert`, wait for the image, deploy again. `scripts/deploy-prod.sh` runs in
registry mode pinning `:sha-<HEAD>` and has no "redeploy the previous tag" mode.

## State of #4680, for the record

Merged as `0acddc70b`, verified on `main` by ancestry and by reading all four new files plus the one
runtime change with a working negative control. Deployed (prod HEAD equals `origin/main`, 0 commits
behind) and production-verified: the new warn wording is present in the running container's `dist`
with its control at 0, `certHedgeCue.js` shipped, tests correctly absent from `dist`, the demo route
answering 404 for a fake token, and **header behavior unchanged at CSP 2 / XFO 2**, which is exactly
what that PR promised since it changed no header behavior. The five post-restart error lines were all
`intel-card-content` / `IncompleteGeneration`, with zero mentions of any file it touched.

One incidental finding on the prod host, unrelated to this work and not acted on: a
`/opt/opportunity-pulse` compose process has been wedged for **63 days**. Worth someone's attention.
