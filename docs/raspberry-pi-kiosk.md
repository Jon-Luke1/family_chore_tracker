# Kitchen display on a Raspberry Pi

The Pi boots straight into a full-screen page that shows every child's chores side by side, with
a spot for the family calendar. Anyone can tab through it with a USB keyboard (or click with a
mouse) and press **Done ✓**. That sends the chore to the parents' Approvals tab, exactly like a
chore sent from a phone. No tokens are awarded until a parent approves.

The display signs in as its own limited **Kitchen** account. It is not a parent: it can't see
balances, rewards or pets, and it can't approve or change anything.

## Part 1: set up the kitchen account (once, on your computer)

1. Deploy the latest version of the app (push to GitHub as usual).
   2. In the Supabase SQL editor, run `supabase/rls-policies.sql`, then `supabase/kiosk.sql`.
3. In the Supabase dashboard go to **Authentication → Users → Add user**. Use an email such as
   `kitchen@yourfamily.example` (it doesn't need to be a real inbox), pick a password, and turn
   on **Auto Confirm User**.
4. Back in the SQL editor, turn that user into the kitchen account (use the same email):

   ```sql
   update profiles set role = 'kiosk', display_name = 'Kitchen'
   where id = (select id from auth.users where email = 'kitchen@yourfamily.example');
   ```

You can try the board from any computer first: open your site's address with `?kiosk` on the end
(for example `https://YOUR-SITE/family_chore_tracker/?kiosk`) and sign in with the kitchen account.
Parents can sign in there too, which is handy for testing.

## Part 2: set up the Pi

Any Pi 4 or Pi 5 works well. A Pi 3 or Zero 2 W will work but may feel slow.

### 1. Install the operating system
1. On your computer, install **Raspberry Pi Imager** (raspberrypi.com/software).
2. Choose your Pi, then **Raspberry Pi OS (64-bit)**, the one *with desktop*, then the SD card.
3. Click **Edit Settings** (or "Next → Edit settings") and fill in: a hostname (e.g. `kitchen`), a
   username and password, your **Wi-Fi** name and password, and your **time zone**. Turn on
   **SSH** so you can manage it later without a keyboard. Save, then write the card.
4. Put the card in the Pi, plug it into the TV with HDMI, and power it on. The first boot takes a
   couple of minutes and ends at the desktop.

### 2. Update and keep the screen on
Open a terminal on the Pi (or SSH in with `ssh yourname@kitchen.local`) and run:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo raspi-config
```

In `raspi-config`: **Display Options → Screen Blanking → No**, so the TV never goes dark. Check
**Localisation Options → Timezone** is right (the clock on the board uses it), then Finish.

### 3. Make it open the chore board on boot

Pick the address first. It is your site's address plus `?kiosk`, for example
`https://YOUR-SITE/family_chore_tracker/?kiosk`.

Create a small start script. Run these over SSH (paste them one line at a time, and change the
address on the `URL=` line to your site's address plus `?kiosk`):

```bash
mkdir -p ~/bin
F=~/bin/kiosk.sh
echo '#!/bin/bash' > $F
echo 'URL="https://YOUR-SITE/family_chore_tracker/?kiosk"' >> $F
echo '# Wait until the page can really be fetched (Wi-Fi, DNS and the clock all ready)' >> $F
echo 'until curl -fsS -m 8 -o /dev/null "$URL" >/dev/null 2>&1; do sleep 3; done' >> $F
echo 'OPTS="--kiosk --noerrdialogs --disable-infobars --no-first-run"' >> $F
echo 'OPTS="$OPTS --disable-session-crashed-bubble --password-store=basic"' >> $F
echo 'OPTS="$OPTS --overscroll-history-navigation=0 --check-for-update-interval=31536000"' >> $F
echo 'if [ -n "$WAYLAND_DISPLAY" ]; then OPTS="$OPTS --ozone-platform=wayland"; fi' >> $F
echo 'exec chromium $OPTS "$URL"' >> $F
chmod +x $F
cat $F
```

Two things matter here. Keep every line short and don't use `\` line continuations: a stray space
after one cuts the command off and the browser then opens its own start page instead of yours. And
the `--ozone-platform=wayland` line makes the browser draw natively instead of through the X11
compatibility layer, which on a Pi 3 is the difference between about 4 and 60 frames a second (key
presses take about 40 ms instead of over half a second).

Now make it run at login. The desktop auto-logs in after the Imager setup. Which file you edit
depends on your version:

- **Newer Raspberry Pi OS (Bookworm / Trixie, uses `labwc`)**, the most likely one:

  ```bash
  mkdir -p ~/.config/labwc
  echo '/home/YOURNAME/bin/kiosk.sh &' >> ~/.config/labwc/autostart
  ```

- **Older Raspberry Pi OS (X11 / LXDE):**

  ```bash
  mkdir -p ~/.config/lxsession/LXDE-pi
  echo '@/home/YOURNAME/bin/kiosk.sh' >> ~/.config/lxsession/LXDE-pi/autostart
  ```

Replace `YOURNAME` with your Pi username. If you're not sure which you have, run
`echo $XDG_SESSION_TYPE`: `wayland` means the first one.

Make sure auto-login to the desktop is on: `sudo raspi-config` → **System Options → Boot / Auto
Login → Desktop Autologin**.

### 4. First sign-in
Reboot (`sudo reboot`). The Pi opens the board and shows **Set up the kitchen display**. Plug in a
keyboard, type the kitchen account's email and password, and press Enter. The Pi stays signed in
from then on. Reboot once more to check it comes straight back to the chore board.

## What's on the screen
- The page is designed for a 20-inch 1280x720 TV and scales to any 16:9 screen, so nothing scrolls.
- The **left third** has one panel per child, in alphabetical order (Elliott on top, Emerson below).
  Each panel scrolls on its own when there are more chores than fit (a "▼ more" hint shows at the
  bottom, and Tab or the arrow keys scroll it for you). Chores are listed most relevant first:
  1. daily chores that are inside their morning or evening window right now,
  2. the other daily chores,
  3. weekly and one-time chores,
  4. goals, then challenges,
  5. chores already sent to a parent ("Sent ⏳").

  Chores that aren't available right now (a morning-only chore in the afternoon, a weekday-only
  chore on Saturday) are left off the board until they are.
- The rest of the screen shows a landscape photo (changes every 10 minutes), the clock, and the
  family calendar space. The photos are public domain and live in `public/kiosk-backgrounds/`
  (credits are in the `CREDITS.md` there). To use your own, drop 1280x720 JPEGs in that folder
  and update the list at the top of `src/components/KioskPage.jsx`.
- If the edges of the picture are cut off on the TV (overscan) or the text looks the wrong size,
  open `sudo raspi-config` → **Display Options** and adjust the resolution (try 1280x720), or turn
  off "overscan" / "picture size" in the TV's own menu (look for "Just Scan" or "Screen Fit").

## Using it
The board has four **windows**: each child's chores, the weather, and the calendar. The selected
window has a thick yellow outline.

- **Tab / Shift+Tab** or **Left / Right** move between the windows.
- **Up / Down** inside a child's window pick a chore (the picked one is outlined), and **Enter** or
  **Space** presses its Done button. A banner confirms it was sent to a parent.
- **Enter** on the **weather** opens the radar. **Escape** (or **Enter** on Close) closes it.
- **Up / Down** in the **calendar** window move it a week at a time, up to about two months ahead.
  **Enter** or **Escape** jump back to this week, and it goes back by itself after a minute with no
  key presses.
- A mouse or touch screen works too: click Done, or the weather.
- The board refreshes by itself every 30 seconds and reloads fully every 6 hours, so it picks up
  new versions of the app on its own.

## Good to know
- **Which chores show:** the same rules as a child's phone. A chore only shows for a child it's
  assigned to (or up for grabs), finished daily chores disappear until tomorrow, and chores
  limited to a day or time of day show greyed out when they're not available.
- **Switching the kitchen account:** change the address in `~/bin/kiosk.sh` to end in
  `?kiosk&signout`, reboot once (this signs the display out), then change it back and reboot
  again to sign in with the new account.
- **Getting out of kiosk mode on the Pi:** press **Alt+F4** to close the browser. SSH in and run
  `pkill chromium` to stop it, or `sudo reboot` to start fresh.
- **If the Wi-Fi drops:** the board shows "Can't reach the chore list right now" and recovers by
  itself when the connection returns.

## Showing the family calendar (this week and next)

The panel under the weather shows two weeks: this week on the top row and next week below, with
each calendar in its own colour. It reads your Google Calendars through a small private function in
Supabase. You'll do this once on your computer.

Google's own "embed" link can't be used here: it only works for calendars made public, and it
can't show two weeks. This route keeps your calendars private.

### 1. Get each calendar's secret address
Each Google user does this for each calendar they want on the TV:
1. Open Google Calendar on a computer (calendar.google.com).
2. Click the gear → **Settings**.
3. In the left list under **Settings for my calendars**, click the calendar.
4. Scroll to **Integrate calendar** and copy **Secret address in iCal format**.

Treat these links like passwords: anyone who has one can read every event on that calendar. Don't
paste them into chat, email or the repository. You can cancel a link any time with **Reset** next
to it in the same place. (Only a calendar's owner can see its secret address, so each person copies
their own.)

### 2. Store them as a Supabase secret
Supabase dashboard → **Edge Functions → Secrets** (or Project Settings → Edge Functions). Add a
secret called `KIOSK_CALENDARS` whose value is a list like this, one entry per calendar (use your own
names and colours):

```json
[
  {"name": "Jon",  "color": "#60a5fa", "url": "PASTE-JON'S-SECRET-ADDRESS-HERE"},
  {"name": "Kids", "color": "#fb923c", "url": "PASTE-ANOTHER-SECRET-ADDRESS-HERE"}
]
```

To add or remove a calendar later, edit this one secret. No redeploy is needed.

### 3. Deploy the function
On your computer, in the project folder (you'll sign in to Supabase in the browser the first time;
your project reference is the part of your Supabase address between `https://` and `.supabase.co`):

```bash
npx supabase@latest login
npx supabase@latest functions deploy kiosk-calendar --project-ref YOUR-PROJECT-REF
```

You also need `supabase/kiosk.sql` to have been run (it provides the check that only the kitchen
account or a parent can use the function).

### 4. Check it
Open the `?kiosk` address. After a few seconds the calendar fills in. If it says "The calendar isn't
connected yet", the function isn't deployed or the secret is missing. Supabase dashboard →
**Edge Functions → kiosk-calendar → Logs** shows what went wrong. The board refreshes the calendar
every 15 minutes, and a calendar that can't be read is simply left out.
