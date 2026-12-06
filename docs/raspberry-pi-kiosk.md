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

Create a small start script:

```bash
mkdir -p ~/bin
nano ~/bin/kiosk.sh
```

Paste this (change the `URL=` line), then save with Ctrl+O, Enter, Ctrl+X:

```bash
#!/bin/bash
URL="https://YOUR-SITE/family_chore_tracker/?kiosk"

# Wait until the internet is up (up to about 2 minutes)
for i in $(seq 1 60); do
  ping -c1 -W2 1.1.1.1 >/dev/null 2>&1 && break
  sleep 2
done

# The browser is called "chromium" on newer versions and "chromium-browser" on older ones
BROWSER=$(command -v chromium || command -v chromium-browser)

exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars \
  --disable-session-crashed-bubble --password-store=basic \
  --overscroll-history-navigation=0 --check-for-update-interval=31536000 \
  "$URL"
```

```bash
chmod +x ~/bin/kiosk.sh
```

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
  Each shows up to four chores at a time. If there are more, it says "+ N more after these" and
  the next ones appear as the first ones are finished. Chores that are already sent for approval
  or not available yet sort to the bottom.
- The rest of the screen shows a landscape photo (changes every 10 minutes), the clock, and the
  family calendar space. The photos are public domain and live in `public/kiosk-backgrounds/`
  (credits are in the `CREDITS.md` there). To use your own, drop 1280x720 JPEGs in that folder
  and update the list at the top of `src/components/KioskPage.jsx`.
- If the edges of the picture are cut off on the TV (overscan) or the text looks the wrong size,
  open `sudo raspi-config` → **Display Options** and adjust the resolution (try 1280x720), or turn
  off "overscan" / "picture size" in the TV's own menu (look for "Just Scan" or "Screen Fit").

## Using it
- **Tab / Shift+Tab** move between the Done buttons (a big yellow ring shows where you are).
- **Arrow keys** move up and down a child's list and left and right between children.
- **Enter** or **Space** presses Done. A banner confirms it was sent to a parent.
- A mouse or touch screen works too.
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

## Adding the family calendar later
The right-hand panel is reserved for it. When you're ready, publish your calendar (for example a
Google Calendar "embed" link) and set `VITE_KIOSK_CALENDAR_URL` to that link where you set the
other `VITE_` settings for your site build, then redeploy. The panel will show it automatically.
