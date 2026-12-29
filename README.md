# Seatscape
Walk through a restaurant in 3D, book a table from the view you like, and order from the tablet when you sit down.

- `/` all restaurants, `/r/:name` one restaurant, `/booking/:code` a booking
- `/owner` platform owner, `/manage/:name` restaurant admin, `/service/:name` waiters and kitchen, `/table` the tablet on a table

There are no passwords. Staff open a private link once per device. Guests scan the code on their table, or tap their table on the site (`/here`). The owner link is printed in the server log at start.

A restaurant has one or more rooms (`layout.rooms`). Table ids are unique across all of them. Waiters can take an order for any table from `/service/:name`; it goes straight to the kitchen. When a bill is marked as paid, the table's screens say thank you and return to the main view.

A booking gets a QR code that opens `/booking/:code`. The guest can have it sent as a phone notification (Web Push, `server/push.ts`; keys are made on first start and kept in the database) or save it as a picture. Staff scan it from the waiter screen: `POST service/:name/scan` checks that it is real, for this restaurant and for now, seats the party and tells the guest. iPhones allow notifications only from a page on the Home Screen.

A party of any size can book any free table. For a big group, staff open the booking and choose **Add tables**: those tables (`bookings.extra`) can't be booked or used by anyone else until the group's bill is closed or the booking is cancelled.

## Run
Needs Bun and Postgres. No packages to install.

    DATABASE_URL=postgres://localhost/tafel bun server/index.ts
    BASE=http://localhost:3000 OWNER=<key after # in the owner link> bun test

| Variable | Needed | What it does |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection |
| `ANTHROPIC_API_KEY` | no | Lets Claude read a photo and lay out the room by itself. Without it, the admin taps the tables in the photo |
| `PHOTO_MODEL` | no | Model for reading photos, `claude-opus-5-6` by default |
| `SEED` | no | `off` stops the two demo restaurants being added |

## Layout
`server/domain.ts` pure rules, `server/index.ts` routes and live updates, `server/auth.ts` private links, `server/photo.ts` photo reading.
`public/js/room.js` the 3D engine, `book.js` the page-turning menu, `dishes.js` the food, then one file per page.
