# MillStock: Phone Sign-Up, Owner Approval and Permissions

People ask to join MillStock with a phone number and password. The owner approves them and ticks exactly which parts of the app each person may use.
No SMS or calls are ever sent; the phone number is only a username.

## Who it's for
- **Owner (admin):** runs the mill stock today. Approves or rejects people, sets and changes their permissions, removes access and resets passwords.
- **Staff:** mill, dispatch and office people who each need only part of the app, e.g. a production operator who only enters production.

## Permission tick-boxes
The owner ticks these one by one for each person. There are no ready-made roles.

| # | Permission | What it allows |
|---|---|---|
| 1 | View stock | See the Stock screen, balances, totals and item details |
| 2 | Export stock PDF | Make and share the one-page stock PDF |
| 3 | View history | See the History screen, filters and totals |
| 4 | Production entry | Add production (single, multi entry, from photo) |
| 5 | Purchase entry | Add purchases (single, multi entry, from photo) |
| 6 | Sales / dispatch entry | Add sales, including "move remaining after sale" |
| 7 | Transfers | Move stock to or from End Cutting and Under/Over, including multi-select move |
| 8 | Add & edit products | Create new sizes/grades and edit an item's size or grade |
| 9 | Delete products | Remove an item from stock |
| 10 | Opening stock import | Import from Excel/CSV or photo |
| 11 | Edit & delete past entries | Amend or delete entries in History |

Some permissions need another one ticked too. The approval screen ticks these automatically and explains why:
- Export PDF, Transfers and Delete products need View stock.
- Edit & delete past entries needs View history.

## Core features and experience
- **Sign-up request:** a new person enters their name, their 10-digit mobile number and a password (at least 8 characters, typed twice). They see "Request sent – waiting for approval".
- **Phone + password sign-in:**
  - Approved people sign in and see only what they are allowed.
  - Pending or rejected people are told their status and cannot enter.
  - Five wrong passwords in a row lock that number for 15 minutes.
- **Owner approvals:**
  - "Access requests" on the owner's Profile tab shows a red count badge.
  - Opening a request shows the name, phone, date and the 11 tick-boxes, all unticked to start.
  - Approve is enabled once at least one box is ticked. Reject needs no ticks.
- **Manage people:** a list of everyone with access, each showing a short summary such as "Production, Sales, View stock". Tapping a person lets the owner:
  - change their ticks, which takes effect on that person's next action
  - remove their access, which signs them out at once
  - reset their password to a temporary one, which they change after signing in
- **The app adapts to each person:**
  - Tabs, buttons and menu items they don't have permission for are hidden, not shown greyed out.
  - Someone without View stock still gets the Multi entry screen for their allowed entry types. Size and grade suggestions appear while typing, but no balances.
  - Someone with only History sees just the History tab.
  - The server also blocks anything not ticked, so hidden actions can't be reached another way.
- **Owner:** keeps signing in with Google and always has every permission.

## User flow
1. A new person taps "Request access", enters name, phone and password, and submits. They see a waiting screen.
2. The owner sees "Access requests (1)" on Profile, opens it, ticks for example Production entry, View stock and View history, and taps Approve.
3. The person signs in with phone and password. They land on Stock with only Production available in the add menus, plus the History tab.
4. Later the owner opens People → that person → adds Sales / dispatch entry → Save. The person gets Sales on their next screen refresh.
5. If someone forgets their password, the owner resets it and tells them the temporary password in person.

## UI/UX feel
- **Sign-in screen:** two clear choices, "Sign in with phone" and "Continue with Google", plus a "Request access" link.
- **Phone field:** number keypad with a fixed +91 prefix. The password field has a show/hide eye.
- **Approval screen:**
  - Permissions are grouped under three headings: See (1–3), Enter (4–7) and Manage (8–11).
  - Large tick rows are easy to tap one-handed, with a one-line description under each.
  - A sticky Approve / Reject bar sits at the bottom.
- **Style:** matches the app's current bold black-and-orange industrial look.

## Implementation phases
- **Phase 1 (MVP – built now):**
  - phone + password sign-up requests
  - owner approval with the 11 tick-box permissions
  - phone sign-in, pending and rejected messages, lockout
  - people list where the owner can edit permissions, remove access and reset passwords
  - users change their own password
  - the app hides what isn't allowed, and the server enforces every permission
  - Google sign-in kept for the owner
- **Phase 2:** each person's name shown on every entry in History, with a "by person" filter and totals.
- **Phase 3:** an activity log of approvals, permission changes and removals, and an option to make another person a second owner/admin.

## Assumptions
- **Phone number:**
  - It is only a username. No SMS, OTP or calls are sent, and it isn't checked as real beyond being a 10-digit Indian mobile (+91).
  - Each phone number can have one account.
  - A rejected person may send a new request later.
- **Password:** required, at least 8 characters.
- **Owner:** the Google account(s) already using the app become owner/admin with all permissions. Only they see and handle access requests.
- **Strangers signing in with Google:** any Google account that has never used the app before is no longer let in automatically and gets an "ask the owner for access" message.
- **New-request alerts:** the owner learns about requests from the badge in the app only. There are no email or SMS alerts.
- **When ticks change:** permission changes apply to the person on their next action or screen refresh, without needing to sign in again.
- **Multi entry from a photo:** it follows the entry permission. Someone with only Production entry can scan only production sheets.
- **Product creation inside Multi entry:** typing a new size or grade there creates the product automatically. This stays allowed for anyone with an entry permission, even without "Add & edit products", so daily entry isn't blocked.
- **Profile tab:** everyone can always open Profile to sign out and change their own password.
