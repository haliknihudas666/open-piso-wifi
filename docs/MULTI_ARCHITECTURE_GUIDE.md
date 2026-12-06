# OpenPisoWiFi Multi-Architecture & Deployment Guide

This guide details the three supported deployment builds for OpenPisoWiFi: OpenWrt Router Mode (Build 1), USB-to-LAN Universal Gateway Mode for Orange Pi / Raspberry Pi / Linux SBCs (Build 2), and ESP32 Wireless Coin Satellites (Build 3), plus remote access via Cloudflare Tunnel & Telegram Bot.

> 🛠️ **Full Step-by-Step Hardware & Wiring Manual:** Check out the [Dedicated Build Guide](https://openpisowifi.nicolei.games/build-guide) (source: [`landing/app/build-guide/page.tsx`](../landing/app/build-guide/page.tsx)).
> ☁️ **Cloudflare Tunnel & Telegram Guide:** See [`docs/CLOUD_AND_INTEGRATIONS_GUIDE.md`](CLOUD_AND_INTEGRATIONS_GUIDE.md).

---

## 1. Architectural Builds Overview

| Capability | Build 1: SBC + OpenWrt Router | Build 2: USB-to-LAN Universal Gateway | Build 3: ESP32 Satellite + Router |
|---|---|---|---|
| **Internet Enforcement** | OpenWrt `nftables` / `fw4` over SSH | **Local Linux `nftables` (`inet piso_portal`)** | `nftables` on OpenWrt or USB-to-LAN host |
| **Captive Portal Host** | Raspberry Pi / Linux SBC (Next.js :3000) | **Orange Pi One / RPi / SBC** (Next.js :3000) | Host SBC or OpenWrt (`127.0.0.1:3000`) |
| **Coinslot Hardware** | Direct SBC GPIO + ESP32 Satellites | Direct SBC GPIO (`libgpiod` / `gpiozero`) + ESP32 | Wireless ESP32 Satellites (`HMAC-SHA256`) |
| **Wi-Fi Hardware** | OpenWrt-flashed router (e.g. Ruijie) | **Any AP, Any Brand** (AP/Bridge Mode, DHCP OFF) | OpenWrt or AP behind USB-to-LAN |
| **Local Admin Console** | `http://192.168.1.240/admin` / `10.0.0.1/admin` | **`http://10.0.0.1/admin`** or WAN IP `/admin` | Host `/admin` dashboard |
| **Remote Admin** | Built-in Cloudflare Tunnel + Telegram Bot | Built-in Cloudflare Tunnel + Telegram Bot | Built-in Cloudflare Tunnel + Telegram Bot |

### Verified Hardware Bill of Materials (BOM):
* **ESP32 DevKit Board:** [Shopee (All Pins / International)](https://s.shopee.ph/3LRZNrLXF6) / [Shopee (Local PH)](https://s.shopee.ph/9zyTKJnBzQ)
* **Ruijie Reyee EW1200G Pro Gigabit Router:** [Shopee](https://s.shopee.ph/gQoE0RlxS)
* **Universal Multi-Coinslot (₱1, ₱5, ₱10, ₱20):** [Allan Coinslot](https://s.shopee.ph/AKbJjpgYbD) / [Weiyu Coinslot](https://s.shopee.ph/2BFc0soeRA)
* **12V Centralized CCTV Switching PSU:** [Shopee](https://s.shopee.ph/4B0gOiQgzp)
* **Quick Lever Terminal Blocks (Solderless):** [Option 1](https://s.shopee.ph/30oj0f9bC4) / [Option 2](https://s.shopee.ph/1BN4pkeSvz)
* **12V to 5V Step-Down Buck Converter (Pi / ESP32 Power):** [USB Output Plug-and-Play](https://s.shopee.ph/8fT5vZTSBc) / [Solder / Screw Terminal Type](https://s.shopee.ph/905wKEhobz)

---

## 2. Build 2: USB-to-LAN Universal Gateway (Orange Pi One / RPi / SBC)

Build 2 turns an **Orange Pi One (Allwinner H3)**, **Orange Pi Zero 3 (H618)**, **Raspberry Pi**, or generic Armbian/Debian SBC into the complete router and captive gateway itself. Any consumer Wi-Fi router or access point (TP-Link, Tenda, Asus, Ruijie, Mercusys) works without flashing OpenWrt, provided it is set to **AP / Bridge Mode** with its own DHCP server turned OFF.

> **OS Requirement:** Use a modern mainline Linux image such as **Armbian Debian 12 (Bookworm)** or **Armbian Debian 13 (Trixie)** (Linux `6.x` kernel, `GLIBC >= 2.35`). Legacy Ubuntu 16.04 / kernel `3.4` images lack `libgpiod`, `nftables`, and Node.js 20 compatibility.

### Physical Topology:
```
ISP Modem/ONT ──[Ethernet]──▶ [SBC Built-in NIC (end0 / eth0): WAN DHCP]
                              [SBC Gateway: nftables inet piso_portal, dnsmasq, Portal :3000, Daemon :4000]
                              [USB-to-LAN (enx... / eth1): Static 10.0.0.1/22] ──▶ Any Wi-Fi AP (AP/Bridge Mode, DHCP OFF)
                                                                                  └── Customer phones & ESP32s (10.0.0.10 - 10.0.3.250)
```

### Multi-Board Default GPIO Pins (Matching Physical Pins 7 / 11 / 13):
| Signal | Header Pin | Raspberry Pi (`rpi`) | Orange Pi One (`orangepi_one`, H3) | Orange Pi Zero 3 (`orangepi_zero3`, H618) | Notes |
|---|---|---|---|---|---|
| **COIN Pulse** | Pin 7 | BCM 4 | `PA6` (line 6) | `PC9` (line 73) | Connect via `10kΩ` inline resistor; H3 requires `PA*`/`PG*` for edge IRQ |
| **INHIBIT Gate** | Pin 11 | BCM 17 | `PA1` (line 1) | `PC6` (line 70) | `HIGH` = locked, `LOW` = accepts coins |
| **BUTTON** *(opt.)* | Pin 13 | BCM 27 | `PA0` (line 0) | `PC5` (line 69) | Momentary button to GND |
| **GND** | Pin 6 / 9 | GND | GND | GND | Common ground with 12V coinslot PSU |

### Installation (Recommended via `install.sh`):
```bash
curl -fsSL https://openpisowifi.nicolei.games/install.sh | sudo bash
```
Choose **Setup Type `2` (USB-to-LAN Universal)** -> confirm your auto-detected board profile -> select your WAN (`end0` / `eth0`) and USB-to-LAN (`enx...` / `eth1`) interfaces. `install.sh` automatically configures swap on `<1 GB` RAM boards, `@prisma/adapter-better-sqlite3` on 32-bit `armv7l`, `python3-libgpiod`, and invokes `setup-pi-gateway.sh` + `pisowifi-gateway.service`.

### Manual / Standalone Gateway CLI:
```bash
sudo bash ./scripts/setup-pi-gateway.sh \
  --wan-iface end0 \
  --lan-iface enx00e04c680b6c \
  --lan-ip 10.0.0.1 \
  --portal-domain wifi.local
```

### Gateway Script Capabilities:
* `sudo ./scripts/setup-pi-gateway.sh --status`: Inspect WAN/LAN IP routing, active `nftables` sets, `dnsmasq` leases, and services.
* `sudo ./scripts/setup-pi-gateway.sh --dry-run`: Preview all configuration changes without modifying the system.
* `sudo ./scripts/setup-pi-gateway.sh --rollback`: Cleanly tear down `nftables` rules, remove `dnsmasq` gateway configs, and restore default networking.

---

## 3. Build 3: Direct ESP32 to OpenWrt Router (LAN-First)

For kiosks operating with an ESP32 coinslot and an OpenWrt router, coin pulses and network authorization **never depend on active internet access**.

### Why Direct LAN Communication is Enforced:
1. **Low Latency (10–25ms):** Direct HTTP/ubus calls between ESP32 and OpenWrt on the local subnet are near-instantaneous. Customers see their session active immediately upon dropping a coin.
2. **Offline Survivability:** If the ISP modem goes down, customers can still insert coins and access internal local network portals, cached services, or offline hotspot menus.
3. **Bandwidth Efficiency:** Zero cellular or broadband quota is consumed for real-time pulse debouncing.
4. **Offline-First Persistence:** Customer sessions, vouchers, and sales are stored locally in SQLite WAL (`portal/prisma/dev.db`) and work with 0% internet dependency.

---

## 4. Remote Admin via Cloudflare Tunnel & Telegram Bot

OpenPisoWiFi requires **no external cloud database, no Vercel/Supabase hosting, and no port forwarding**:

- **Built-In Cloudflare Tunnel (`cloudflared`)**: Managed straight from `/admin`, exposing only the Admin PIN login over HTTPS (`*.trycloudflare.com/admin` Quick Tunnel or custom Named Tunnel token) while returning `401 Unauthorized` on captive-portal and coin-slot routes.
- **Telegram Bot Alerts & Controls**: Outbound long-polling works behind any CGNAT (`@BotFather` token + Admin Chat ID in `/admin`), pushing instant coin alerts, 12 AM EOD sales reports, and supporting `/tunnel`, `/sales`, `/slots`, `/emptybox`, `/wan`, and `/shield`.

See [`docs/CLOUD_AND_INTEGRATIONS_GUIDE.md`](CLOUD_AND_INTEGRATIONS_GUIDE.md) for the step-by-step setup.

---

## 5. Security & Authentication Model

1. **ESP32 Satellite Security:**
   * Satellite coinslots use a pre-shared token `SATELLITE_SECRET` configured in `daemon/.env` and [`firmware/esp32-satellite/esp32-satellite.ino`](../firmware/esp32-satellite/esp32-satellite.ino), with HMAC-SHA256 payload signing and NVS offline pulse buffering.
   * External devices on customer Wi-Fi attempting to call `/api/coinslots/pulse` or `/enable` without valid auth are rejected (`401 Unauthorized`).
2. **Simulator Guard:**
   * `/api/coins/simulate` is disabled in production and restricted to authenticated loopback requests.
3. **Admin & Proxy Boundary:**
   * Next.js binds strictly to `127.0.0.1:3000` behind the daemon Port 80 HMAC proxy (`x-proxy-auth`), and admin logins verify `scrypt`-hashed PINs with `HttpOnly; SameSite=Strict` cookies.
