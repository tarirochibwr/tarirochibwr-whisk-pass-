# Whisk Pass

Run (Node 20 or later, no packages to install):

    TILL_PIN=choose-a-long-pin node server.js

Customers: http://localhost:3000    Till: http://localhost:3000/till

## Flow
Order (app, drive-through or in store) -> order number -> till -> payment recorded -> receipt -> stamps and coupons.

## Not connected yet
- ZIMRA FDMS: `fiscal.js` is a placeholder. Receipts are NOT fiscal tax invoices.
- Card machine: payment is recorded by hand. Square does not process cards in Zimbabwe.
- WhatsApp: orders arriving by message are typed into the till; receipts are sent by tapping a link.
- Refunds: not built, so stamps are not removed after a refund.

## Before going live
Host behind HTTPS, back up data.json (it holds phone numbers), and add limits against fake online orders.

## GitHub Pages (menu and WhatsApp ordering only)
In the repository: Settings > Pages > Deploy from a branch > main, folder /docs.
The till, order numbers and stamps need server.js on a server; GitHub Pages cannot run it.
`docs/index.html` and `public/index.html` are the same file. Update both together.
Never upload data.json: it holds customers' phone numbers.

Reward rule: each coupon works once and a customer holds one unused coupon at a time. Extra drinks carry over, up to 4 stamps.
Redeem every code at the till before the class; a screenshot alone proves nothing.
Coupons can be transferred at the till (owner's number required). The old code stops working, and a friend who already holds an unused coupon cannot receive another.
Each coupon has its own code and Code 39 barcode (/coupon?code=...). It gives one class (Redeem on the till) or one matcha drink (enter it before Mark paid). It can be transferred once.
