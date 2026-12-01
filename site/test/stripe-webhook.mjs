// Local check for the Stripe webhook. Start `npm run dev` with STRIPE_WEBHOOK_SECRET=whsec_local_test_only in .dev.vars, then: node test/stripe-webhook.mjs
import crypto from "node:crypto";
const B = "http://127.0.0.1:8799", SECRET = "whsec_local_test_only";
const sign = (raw, t = Math.floor(Date.now() / 1000), secret = SECRET) => `t=${t},v1=${crypto.createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
async function post(ev, sig) {
  const raw = JSON.stringify(ev);
  const r = await fetch(`${B}/api/stripe/webhook`, { method: "POST", body: raw, headers: { "Content-Type": "application/json", "Stripe-Signature": sig ?? sign(raw) } });
  return [r.status, await r.text()];
}
const run = Date.now();
const session = (over = {}) => ({ id: `cs_test_${run}`, object: "checkout.session", payment_link: "plink_1UgzKWPXkmSGPbXBnzOpExad", payment_status: "paid", livemode: false,
  amount_total: 2900, currency: "usd", payment_intent: `pi_test_${run}`, customer_details: { email: "buyer@example.com", name: "Test Buyer" },
  custom_fields: [{ key: "sponsorname", text: { value: "Acme Secrets" } }, { key: "sponsorurl", text: { value: "acme.dev/patchline" } }, { key: "sponsorline", text: { value: "Rotate leaked keys in one click.\u0007 <b>x</b>" } }], ...over });
const ev = (type, obj, id = `evt_${type}_${run}`) => ({ id, type, data: { object: obj } });
const log = (k, v) => console.log(k.padEnd(44), JSON.stringify(v));
const raw = JSON.stringify(ev("checkout.session.completed", session()));
log("no signature", await post(ev("checkout.session.completed", session()), ""));
log("wrong secret", await post(ev("checkout.session.completed", session()), sign(raw, undefined, "whsec_wrong")));
log("stale timestamp (10 min)", await post(ev("checkout.session.completed", session()), sign(raw, Math.floor(Date.now() / 1000) - 600)));
log("other payment link", await post(ev("checkout.session.completed", session({ id: `cs_other_${run}`, payment_link: "plink_other" }), `evt_other_${run}`)));
log("unpaid session", await post(ev("checkout.session.completed", session({ id: `cs_unpaid_${run}`, payment_status: "unpaid" }), `evt_unpaid_${run}`)));
log("valid paid order", await post(ev("checkout.session.completed", session())));
log("same event again (Stripe retry)", await post(ev("checkout.session.completed", session())));
log("same session, new event id", await post(ev("checkout.session.completed", session(), `evt_dup_session_${run}`)));
log("ignored event type", await post(ev("invoice.paid", { id: "in_1" })));
const s2 = session({ id: `cs_test2_${run}`, payment_intent: `pi_test2_${run}`, custom_fields: [{ key: "sponsorname", text: { value: "Evil" } }, { key: "sponsorurl", text: { value: "javascript:alert(1)" } }, { key: "sponsorline", text: { value: "x" } }] });
log("second order, bad url", await post(ev("checkout.session.completed", s2, `evt_s2_${run}`)));
log("refund of second order", await post(ev("charge.refunded", { id: "ch_1", object: "charge", payment_intent: `pi_test2_${run}`, refunded: true })));
// Refund handling (Sloane, Nov 29): partial refunds leave the order; a refund with no matching order doesn't use up the event id.
const s3 = session({ id: `cs_test3_${run}`, payment_intent: `pi_test3_${run}` });
log("third order", await post(ev("checkout.session.completed", s3, `evt_s3_${run}`)));
log("partial refund of third order", await post(ev("charge.refunded", { id: "ch_3", object: "charge", payment_intent: `pi_test3_${run}`, refunded: false, amount: 2900, amount_refunded: 1000 }, `evt_partial_${run}`)));
const early = ev("charge.refunded", { id: "ch_4", object: "charge", payment_intent: `pi_test4_${run}`, refunded: true, amount: 2900, amount_refunded: 2900 }, `evt_early_${run}`);
log("refund before its order exists", await post(early));
log("its order arrives", await post(ev("checkout.session.completed", session({ id: `cs_test4_${run}`, payment_intent: `pi_test4_${run}` }), `evt_s4_${run}`)));
log("Stripe redelivers the refund", await post(early));
log("refund on an unrelated charge", await post(ev("charge.refunded", { id: "ch_5", object: "charge", payment_intent: "pi_someone_else", refunded: true, amount: 5000, amount_refunded: 5000 }, `evt_other_refund_${run}`)));
console.log("RUN", run);
