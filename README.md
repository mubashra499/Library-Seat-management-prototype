# Smart Library Seat Booking System — Student Portal

Student-only upgrade of the earlier Library Seat Management prototype. HTML5, CSS3, vanilla JavaScript and browser LocalStorage. There is no admin panel, librarian view, login or backend.
The only external scripts are the two QR libraries (CDN), so the first load needs internet.

**Files:** `index.html` · `style.css` · `script.js` · `README.md`

## Run with VS Code Live Server
1. Install VS Code and the **Live Server** extension.
2. Open this folder, right-click `index.html` → **Open with Live Server**.
3. The camera works on `localhost`. On a phone over plain HTTP, use the image upload, *Simulate scan* or manual form instead.

The app opens on the Dashboard with a demo student (**Sara Ahmed, BSCS-2024-014**) who already has three weeks of study history. Edit the profile under *My Profile*.

## What was kept and what is new
Kept from the previous version: seat map (50 seats, four zones), booking with overlap/double-booking checks, 15-minute no-show release, per-seat QR check-in/out, waiting list with 10-minute offers, notifications, overstay tracking, demo reset.
New: booking calendar, favourite seats, seat recommendations, quick booking, daily/weekly/monthly analytics, complaints, verification checklist, profile preferences, data export, accessibility improvements.

## Sections (student only)
| Section | What you can do |
|---|---|
| Dashboard | Welcome, available/occupied seats, active and upcoming bookings, studied today/this week, quick booking (best seat for now), seats by zone, recent history, latest notifications, opening hours (08:00–22:00, open/closed) |
| Book a Seat | Calendar for the next 8 days, start-time chips, duration, zone/status/search filters, favourites-only filter, recommendations, floor map with colour-coded seats, seat details, confirm dialog, waiting-list button when nothing is free |
| My Bookings | Active / upcoming / completed / expired / cancelled, booking QR, details, cancellation |
| QR Verification | Camera scan, scan from image, manual fallback (booking ID + seat number), simulated scan, booking QR, seat QR (download or print all 50), verification checklist |
| Waiting List | Queue position, 10-minute claim, pass-on to the next student, one entry per student |
| Notifications | Confirmations, cancellations, reminders, check-in/out, ending soon, overstay and checkout reminders, queue and offers, complaint updates |
| Study Analytics | Daily, weekly (7 days) and monthly (30 days) hours, total visits, most-used zones, booking history with actual study time |
| Report a Problem | Chair, table, light, fan, AC, Wi-Fi, computer or other problem, description, optional photo, status tracking |
| My Profile | Name, ID, department, semester, email, favourite zone, default duration, favourite seats, grace/claim settings, data export, reset |

## Rules enforced
* Max **2** active/upcoming bookings and **6** booked hours per day. No overlapping bookings. Library hours 08:00–22:00. No double booking of a seat.
* A reservation not checked in within **15 minutes** of its start expires and the seat is released. A seat of a **checked-in** student is **never** released automatically. It stays occupied until check-out (overstay is tracked and shown).
* Reminders: upcoming booking, check in (last minutes), ending soon (10 minutes before the end), overstay alert, checkout reminder every 15 minutes while overstaying.
* **Study time = time between check-in and check-out.** Reserved time that was not used is never counted.

## QR verification
Every seat has its own QR (`LSS|seat|token`). Every booking has a booking QR (`LSB|id|token`). A check-in verifies, in this order: student identity, booking ID, booked seat versus scanned seat, booking status, existing check-in status, and date/time (opens 10 minutes before the start, closes at the grace deadline). The result shows each check as passed, failed or skipped. Example: booking for A-04, scan of A-05 → rejected with “Wrong seat”. Check-out is only possible after a valid check-in. Duplicate check-in or check-out is rejected. A booking QR alone never checks you in.

**Production note:** the seat and booking tokens here are random identifiers stored in LocalStorage. Anyone who can open the browser's developer tools can read or edit them. Real security needs a backend that issues **signed (or rotating) tokens**, verifies them on a trusted server and checks the student's authenticated identity.

## Testing instructions
Tip: *My Profile → Account settings* → grace period **1 minute** speeds up no-show tests. Booking is possible 08:00–22:00 only.

1. **Profile editing:** My Profile → change name/email/favourite zone → Save. Try an invalid email.
2. **Booking:** Book a Seat → pick a green seat → Reserve → Confirm.
3. **Double booking:** book the same seat for an overlapping time (rejected). Book another seat at an overlapping time (rejected).
4. **QR check-in:** QR Verification → *Check in* → Seat QR panel: choose the booked seat → *Simulate scan*. (Book with start “Now”.)
5. **Wrong seat:** choose another seat → *Simulate scan* → rejected, with the checklist.
6. **Invalid QR:** type `hello` in the booking ID field → rejected.
7. **Duplicate check-in:** simulate the correct seat again → rejected.
8. **Checkout:** switch to *Check out* → simulate the booked seat.
9. **Overstay:** book a 1-hour session, check in, then in the browser console run
   `Store.update('bookings', l => { const b = l.find(x => x.status === 'checked_in' && !x.demo); b.end = Date.now() - 1000; b.start -= 7200000; })`. Within 5 seconds you get an overstay alert and the dashboard shows the overstay timer.
10. **No-show release:** with a 1-minute grace period book “Now” and wait. The booking expires and the seat is free.
11. **Waiting list:** My Profile → *Fill every free seat* → *Add 2 students ahead of me* → Book a Seat → *Join waiting list* → *Free one occupied seat*. Let the offer expire to see it pass on.
12. **Limits:** book twice, then try a third booking (blocked). Try booking more than 6 hours in a day.
13. **Notifications:** open the bell or Notifications after the steps above.
14. **Complaints:** Report a Problem → save a report with and without a photo → add a note, resolve, reopen, withdraw.
15. **Persistence:** refresh (F5). Everything remains.
16. **Mobile:** F12 → device toolbar → 375 px width.

An automated run of these workflows (74 checks in a simulated browser) passed. The real camera, photo attachment and the visual layout on phones were **not** tried in a real browser, so please check them once.

## Limitations of LocalStorage
* Data lives in one browser on one device. There is **no sync**. Other students are simulated, so this is not a real-time multi-user system.
* Nothing runs while the page is closed. Expiry, offers and reminders run while the page is open (on load, every 5 seconds, on tab focus, before every action) and are applied on the next visit.
* Browser notifications work only while the page is open, and only if you allow them.
* LocalStorage holds about 5 MB. Complaint photos are shrunk to fit.
* Users can edit their own data in developer tools.

## Features that need a real backend
Real-time seat status for all students, trustworthy waiting-list offers and e-mails/push notifications, signed QR tokens and server-side verification, real accounts and university login, sending complaints to library or maintenance staff, and any admin or librarian tools (not part of this student-only version).

## Latest additions
Facility filters (also drive recommendations), 30-minute extensions (max 2), 15-minute breaks (max 2, seat released if missed), crowd level, daily study goal and streak. 'Comfortable seating' is sample data (every third seat).

Update: camera/QR scanning and seat QR codes were removed (older README text about them no longer applies). Check in/out uses booking ID + seat number. Added Attendance and Study Timer pages.

Update: Study goal, Study Timer and Attendance were removed. My Profile holds only name, roll no, section, batch and contact no. Seat cards restyled.
