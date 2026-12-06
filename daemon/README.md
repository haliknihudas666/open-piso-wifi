# ⚡ OpenPisoWifi - Hardware Daemon & Router Controller

A lightweight background daemon for **OpenPisoWifi** running on **Node.js 20 LTS / tsx / Bun**. It interfaces with multi-coin acceptor slots (**Weiyu WY-616**, **CL168**, **Allan 1239A**, **HX-616**) via **multi-board SBC GPIO** (`gpiozero`/`lgpio` on Raspberry Pi and `python3-libgpiod` v2/v1 on **Orange Pi One**, **Orange Pi Zero 3**, and Armbian SBCs) or **ESP32 satellites**, and manages client authorization, QoS, and firewall rules in either **OpenWrt SSH mode (`fw4_nftables`)** or **USB-to-LAN Local Linux Gateway mode (`local_linux`)**.

---

## 🛠 Features

- **🪙 Multi-Coin Pulse Train Aggregation**: Detects falling-edge GPIO pulses for multi-denomination coins (₱1, ₱5, ₱10, ₱20) with `12ms–400ms` ESD/stuck-LOW tamper filtering and active Inhibit gating.
- **🔒 Active Inhibit Pin Gating**: Boots with the coin slot **physically blocked** (Inhibit pin `HIGH`) and pulls `LOW` only when the customer clicks **"Insert Coin"** (default 90s countdown).
- **🧩 Multi-Board Profiles & Hot-Reload (`services/board-profiles.ts`)**: Auto-detects `/proc/device-tree/model` (`rpi`, `orangepi_one`, `orangepi_zero3`, `generic_sbc`, `x86_serial`), maps logical pins to physical header pins, and picks the main Allwinner `pio` `gpiochip` controller automatically in `scripts/gpio-bridge.py`. Allows hot-reloading pins at runtime via `/api/gpio/config` or Admin Settings.
- **🔀 Dual-Mode `RouterController` (`fw4_nftables` & `local_linux`)**:
  - **OpenWrt Mode (`fw4_nftables`)**: Controls `table inet piso_portal`, UCI Wi-Fi, and CAKE/`tc` QoS on OpenWrt over SSH.
  - **USB-to-LAN Mode (`local_linux`)**: Manages local Linux `nftables` `inet piso_portal` sets (`piso_auth`, `piso_whitelist`, `piso_blacklist`), `/var/lib/misc/dnsmasq.leases`, `/etc/openpiso/` boot persistence, and `LAN_IFACE`/`WAN_IFACE` directly without SSH.
- **🧪 Cross-Platform Simulation Mode**: Automatically switches to simulation mode on non-Linux hosts (Windows/macOS) or when `GPIO_BACKEND` is disabled.

---

## 🔌 Hardware Wiring Diagram (Physical Pins 7 / 11 / 13)

Multi-coin acceptors (**Weiyu WY-616**, **CL168**, **Allan 1239A**, **HX-616**) run on **12V DC**. Place a **10kΩ series resistor** inline on the Coin signal wire (plus a 4.7kΩ divider to GND if your acceptor outputs 5V–12V on signal) and tie 12V PSU GND to SBC GND.

```
  +-------------------------------------+
  | 🪙 Coin Acceptor (Weiyu WY-616 / Allan / CL168)
  |  • 12V DC Power (+)                 | <--- 12V 2A+ Power Supply (+)
  |  • Ground / DC Power (-)            | <--- 12V Supply GND & SBC GND (Pin 6/9/14/20)
  |  • Inhibit / Block Line             | <--- Physical Pin 11 (RPi BCM 17 / OPi One PA1)
  |  • Coin Signal Line                 |
  +------------------+------------------+
                     │
                     │   [ 10kΩ Resistor in series ]
                     └───/\/\/\/\───────┬───────────────────> Physical Pin 7
                                        │                     (RPi BCM 4 / OPi One PA6)
                                 [ 4.7kΩ Resistor ]*
                                        │  *(Optional divider if coin line outputs 5V–12V)
  +-------------------------------------┴-------------------+
  |  SBC Ground (Physical Pin 6 / 9 / 14 / 20 / 39)         |
  +---------------------------------------------------------+
```

### Multi-Board Pin Mapping Reference:
| Function | Physical Header Pin | Raspberry Pi (`rpi`) | Orange Pi One (`orangepi_one`, H3) | Orange Pi Zero 3 (`orangepi_zero3`, H618) | Description / Logic |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **COIN Input** | **Pin 7** | **BCM 4** | **`PA6` (GPIO 6)** | **`PC9` (GPIO 73)** | Edge pulse train (`PA*`/`PG*` required for IRQ on H3) |
| **INHIBIT Output**| **Pin 11** | **BCM 17** | **`PA1` (GPIO 1)** | **`PC6` (GPIO 70)** | `HIGH` = Slot Blocked, `LOW` = Slot Accepts Coins |
| **BUTTON Input** *(Optional)* | **Pin 13** | **BCM 27** | **`PA0` (GPIO 0)** | **`PC5` (GPIO 69)** | Physical "Insert Coin" button to GND |
| **Ground (GND)** | **Pin 6 / 9 / 14 / 20 / 39**| GND | GND | GND | Common ground reference with 12V PSU |

---

## ⚙️ Environment Variables (`.env`)

Create or update `.env` in `daemon`:

```env
PORT=4000
PORTAL_PORT=3000
PORTAL_DOMAIN="wifi.local"
PORTAL_IP=10.0.0.1        # 10.0.0.1 in USB-to-LAN mode, or 192.168.1.240 in OpenWrt mode

# Router Control Mode: "fw4_nftables" (OpenWrt SSH) OR "local_linux" (USB-to-LAN Gateway)
ROUTER_MODE=local_linux
LAN_IFACE=enx00e04c680b6c
WAN_IFACE=end0

# Used in OpenWrt SSH mode:
ROUTER_IP=192.168.1.1
ROUTER_SSH_PORT=22
ROUTER_SSH_USER=root
ROUTER_SSH_KEY_PATH=/root/.ssh/id_rsa

# Multi-Board Hardware GPIO Configuration
# rpi defaults:        COIN=4, INHIBIT=17, BUTTON=27, GPIO_BACKEND=auto
# orangepi_one (H3):   COIN=6 (PA6), INHIBIT=1 (PA1), BUTTON=0 (PA0), GPIO_BACKEND=gpiod
# orangepi_zero3:      COIN=73 (PC9), INHIBIT=70 (PC6), BUTTON=69 (PC5), GPIO_BACKEND=gpiod
BOARD_PROFILE=orangepi_one
GPIO_BACKEND=gpiod
COIN_GPIO_PIN=6
INHIBIT_GPIO_PIN=1
BUTTON_GPIO_PIN=0
INHIBIT_ACTIVE_HIGH=true

DAEMON_API_SECRET=replace-with-64-hex-secret
SATELLITE_SECRET=replace-with-64-hex-secret
SHIELD_SECRET=replace-with-64-hex-secret
```

---

## 🚀 Getting Started

### 1. Install Dependencies
Using [Bun](https://bun.sh/) (recommended):
```bash
bun install
```
Or using npm:
```bash
npm install
```

### 2. Run in Development / Simulation Mode
```bash
npm run dev
# or
bun run dev
```

*Daemon listens on `http://127.0.0.1:4000`.*

---

## 📡 REST API Reference

### 🪙 Coin Acceptor & Hardware Endpoints
| Endpoint | Method | Body / Params | Description |
| :--- | :--- | :--- | :--- |
| `/api/coins` | `GET` | — | Returns `{ pulses: number, gpioAvailable: boolean, coinSlotEnabled: boolean }` |
| `/api/coins/simulate` | `POST` | `{ amount?: number, pulses?: number }` | Injects simulated coin pulses into the counter |
| `/api/coins/clear` | `POST` | — | Resets pending coin pulse counter to 0 and re-locks slot |
| `/api/inhibit` | `POST` | `{ enabled: boolean }` | Unlocks (`enabled: true`) or blocks (`enabled: false`) the physical coin slot |
| `/api/gpio/config` | `POST` | `{ coinPin?: number, inhibitPin?: number }` | Dynamically changes and reinitializes GPIO BCM pins at runtime |
| `/api/hardware/debug` | `GET` | — | Returns live hardware state, slot status, pending coins, active pins, and event log |
| `/api/hardware/debug/clear` | `POST` | — | Clears all recorded hardware event log entries |

### 🛡 Authorization & Firewall Endpoints
| Endpoint | Method | Body / Params | Description |
| :--- | :--- | :--- | :--- |
| `/api/authorize` | `POST` | `{ mac: string, durationMinutes: number, ip?: string }` | Adds MAC to OpenWrt `piso_auth` nftables set with duration timeout |
| `/api/deauthorize` | `POST` | `{ mac: string }` | Immediately removes client MAC from OpenWrt `piso_auth` set |
| `/api/router/flush` | `POST` | — | Flushes all active authorized MACs from the firewall table |
| `/api/router/sync` | `POST` | `{ sessions: Array<{ macAddress, remainingMinutes }> }` | Bulk syncs active sessions into the OpenWrt firewall |

### 📡 Router Control & Wireless Endpoints
| Endpoint | Method | Body / Params | Description |
| :--- | :--- | :--- | :--- |
| `/api/router/status` | `GET` | — | Returns OpenWrt router status (connected, mode, host, system info) |
| `/api/router/test` | `POST` | `{ host, port, username, password, privateKeyPath, mode }` | Tests SSH credentials to OpenWrt router |
| `/api/router/config` | `POST` | Partial router config object | Dynamically updates router controller configuration |
| `/api/router/arp` | `GET` | `?ip=192.168.1.X` | Resolves MAC address from IP via OpenWrt ARP / DHCP table |
| `/api/router/dhcp` | `GET` | — | Returns active DHCP leases array from `/tmp/dhcp.leases` on OpenWrt |
| `/api/router/wifi` | `GET` | — | Fetches 2.4GHz and 5GHz wireless SSIDs, channels, and security settings |
| `/api/router/wifi` | `POST` | Wireless settings object | Applies new SSIDs, channels, and encryption to OpenWrt radios |
| `/api/router/qos` | `POST` | `{ downloadMbps: number, uploadMbps: number }` | Applies bandwidth speed limits on OpenWrt using `tc-tiny` |
| `/api/router/reboot` | `POST` | — | Gracefully reboots the OpenWrt router via SSH |

### 🚫 Device Access Control Endpoints
| Endpoint | Method | Body / Params | Description |
| :--- | :--- | :--- | :--- |
| `/api/router/whitelist` | `POST` | `{ action: 'add' \| 'remove', mac: string }` | Adds/removes MAC from permanent VIP whitelist set (`piso_whitelist`) |
| `/api/router/blacklist` | `POST` | `{ action: 'add' \| 'remove', mac: string }` | Adds/removes MAC from banned blacklist set (`piso_blacklist`) |
| `/api/router/devices/sync` | `POST` | `{ whitelist: string[], blacklist: string[] }` | Bulk synchronizes whitelist and blacklist sets on OpenWrt |

---

## 🔑 SSH Key Setup (Raspberry Pi -> OpenWrt)

To allow the Raspberry Pi daemon to execute commands on the OpenWrt router without password prompts:

```bash
cd scripts
bash setup-ssh-keys.sh
```

Or run the 1-click router deployer:
```bash
bash ../scripts/deploy-router.sh
```
