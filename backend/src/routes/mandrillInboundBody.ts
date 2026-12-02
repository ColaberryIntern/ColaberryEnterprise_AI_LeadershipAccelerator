/**
 * Body parser for Mandrill's inbound (reply) webhook, POST /api/webhook/mandrill/inbound.
 *
 * WHY THIS EXISTS (RND-7, 2026-12-01). Mandrill delivers each reply as ONE url-encoded POST whose
 * `mandrill_events` field carries the whole message: text, HTML and the raw MIME, including any
 * inline images. The route used `express.urlencoded()` with body-parser's default 100 KB limit, so
 * any reply with a signature logo or a quoted HTML email threw `PayloadTooLargeError` before the
 * handler ran, the route answered 500, and the reply was dropped. Every reply to Maya's Open House
 * emails (Reply-To maya@reply.colaberry.ai) went this way: about 1,000 sends from Nov 19 and zero
 * recorded replies. Reproduced live 2026-12-02 00:45 UTC with a test reply from ali@.
 *
 * WHY 80 MB (RND-8, Ali-approved 2026-12-01). Mandrill accepts messages up to 25 MB, and its
 * webhook carries each attachment twice (in the raw MIME and in the attachments field), base64 and
 * url-encoded, so a max-size reply is about 70 MB on the wire. nginx has an exact-match location for
 * this path at the same 80m (nginx/nginx.conf), so the edge and this parser are one limit: anything
 * nginx forwards, this parser accepts. mandrillInboundBody.test.ts pins the two values together.
 * RND-7 first set 1 MB, matching nginx's old default cap, before the nginx raise was approved.
 *
 * Failure mode: a body over the limit still fails here, but now as a 413 that names the cause,
 * not an opaque 500. Mandrill does not keep inbound mail, so a dropped reply is unrecoverable.
 */
import express from 'express';

/** Must equal nginx's effective client_max_body_size for /api/webhook/mandrill/inbound. */
export const MANDRILL_INBOUND_BODY_LIMIT = '80mb';

export const mandrillInboundBody = express.urlencoded({ extended: false, limit: MANDRILL_INBOUND_BODY_LIMIT });
