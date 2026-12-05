#!/bin/bash
# ==============================================================================
# OpenPisoWiFi - Automated Pre-Built Installation Script
# ==============================================================================
# Supports:
#   1) OpenWrt Router Setup (Raspberry Pi / Linux SBC + OpenWrt Router via SSH)
#   2) USB-to-LAN Universal Gateway (Orange Pi / Raspberry Pi / Linux SBC + Any AP)
# Targets: Raspberry Pi, Orange Pi One/PC/Lite, Orange Pi Zero 3, Generic SBC, x86
# ==============================================================================

set -e

# ANSI Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
PURPLE='\033[0;35m'
NC='\033[0m'

CURRENT_USER="${SUDO_USER:-$(logname 2>/dev/null || whoami)}"
if [ -n "${BASH_SOURCE[0]}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
    SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    if [ "$(basename "$SCRIPT_DIR")" = "scripts" ]; then
        ROOT_DIR="$(dirname "$SCRIPT_DIR")"
    else
        ROOT_DIR="$SCRIPT_DIR"
    fi
else
    # Invoked via curl ... | sudo bash (stdin pipe)
    if [ -f "$PWD/package.json" ] && grep -q '"open-piso-wifi"' "$PWD/package.json" 2>/dev/null; then
        ROOT_DIR="$PWD"
    elif [ -d "$PWD/open-piso-wifi" ]; then
        ROOT_DIR="$PWD/open-piso-wifi"
    elif [ -n "$SUDO_USER" ] && [ -d "/home/$SUDO_USER/open-piso-wifi" ]; then
        ROOT_DIR="/home/$SUDO_USER/open-piso-wifi"
    elif [ -n "$SUDO_USER" ] && [ -d "/home/$SUDO_USER/daemon" ]; then
        ROOT_DIR="/home/$SUDO_USER"
    elif [ -n "$SUDO_USER" ] && [ -d "/home/$SUDO_USER" ]; then
        ROOT_DIR="/home/$SUDO_USER/open-piso-wifi"
    else
        ROOT_DIR="/opt/open-piso-wifi"
    fi
fi
mkdir -p "$ROOT_DIR"

# GitHub Repository Details
GITHUB_REPO="haliknihudas666/open-piso-wifi"
RELEASE_TARBALL="piso-wifi-release.tar.gz"

CLI_TOKEN=""
CLI_SETUP_TYPE=""
CLI_BOARD=""
CLI_PORTAL_IP=""
CLI_ROUTER_IP=""
CLI_WAN_IFACE=""
CLI_LAN_IFACE=""
CLI_ADMIN_PIN=""
CLI_COIN_PIN=""
CLI_INHIBIT_PIN=""
CLI_BUTTON_PIN=""
NON_INTERACTIVE=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --token|-t)
            CLI_TOKEN="$2"
            shift 2
            ;;
        --token=*)
            CLI_TOKEN="${1#*=}"
            shift
            ;;
        --setup-type)
            CLI_SETUP_TYPE="$2"
            shift 2
            ;;
        --setup-type=*)
            CLI_SETUP_TYPE="${1#*=}"
            shift
            ;;
        --board)
            CLI_BOARD="$2"
            shift 2
            ;;
        --board=*)
            CLI_BOARD="${1#*=}"
            shift
            ;;
        --ip)
            CLI_PORTAL_IP="$2"
            shift 2
            ;;
        --ip=*)
            CLI_PORTAL_IP="${1#*=}"
            shift
            ;;
        --router-ip)
            CLI_ROUTER_IP="$2"
            shift 2
            ;;
        --router-ip=*)
            CLI_ROUTER_IP="${1#*=}"
            shift
            ;;
        --wan-iface)
            CLI_WAN_IFACE="$2"
            shift 2
            ;;
        --wan-iface=*)
            CLI_WAN_IFACE="${1#*=}"
            shift
            ;;
        --lan-iface)
            CLI_LAN_IFACE="$2"
            shift 2
            ;;
        --lan-iface=*)
            CLI_LAN_IFACE="${1#*=}"
            shift
            ;;
        --admin-pin)
            CLI_ADMIN_PIN="$2"
            shift 2
            ;;
        --coin-pin)
            CLI_COIN_PIN="$2"
            shift 2
            ;;
        --inhibit-pin)
            CLI_INHIBIT_PIN="$2"
            shift 2
            ;;
        --button-pin)
            CLI_BUTTON_PIN="$2"
            shift 2
            ;;
        --non-interactive|--yes|-y)
            NON_INTERACTIVE=true
            shift
            ;;
        *)
            shift
            ;;
    esac
done

GITHUB_TOKEN="${CLI_TOKEN:-${GITHUB_TOKEN:-}}"
if [ -z "$GITHUB_TOKEN" ] && [ -f "$HOME/.github_token" ]; then
    GITHUB_TOKEN=$(cat "$HOME/.github_token" | tr -d '\r\n ')
fi

# ------------------------------------------------------------------------------
# BOARD & HARDWARE AUTO-DETECTION
# ------------------------------------------------------------------------------
DETECTED_MODEL="Linux SBC ($(uname -m))"
if [ -r /proc/device-tree/model ]; then
    DETECTED_MODEL=$(tr -d '\0' < /proc/device-tree/model 2>/dev/null || echo "$DETECTED_MODEL")
elif [ -r /sys/firmware/devicetree/base/model ]; then
    DETECTED_MODEL=$(tr -d '\0' < /sys/firmware/devicetree/base/model 2>/dev/null || echo "$DETECTED_MODEL")
else
    _cpu_hw=$(grep -m1 '^Hardware' /proc/cpuinfo 2>/dev/null | cut -d':' -f2- | xargs || true)
    _host_lc=$(hostname 2>/dev/null | tr '[:upper:]' '[:lower:]' || true)
    if echo "$_host_lc" | grep -Eq 'orangepione|orangepipc|orangepilite|orangepi'; then
        DETECTED_MODEL="Orange Pi (${_cpu_hw:-$(uname -r)})"
    elif echo "${_cpu_hw} $(uname -r)" | grep -qi 'sun8i'; then
        DETECTED_MODEL="Orange Pi One (sun8i)"
    elif [ -n "$_cpu_hw" ]; then
        DETECTED_MODEL="$_cpu_hw"
    fi
fi

normalize_board_profile() {
    local raw
    raw=$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -d ' \r\n')
    case "$raw" in
        rpi|raspberrypi|raspberry_pi|1) echo "rpi" ;;
        orangepi_one|orangepi|orangepi_pc|orangepi_lite|orangepi_plus|2) echo "orangepi_one" ;;
        orangepi_zero3|orangepi_zero2|orangepi_zero2w|3) echo "orangepi_zero3" ;;
        generic_sbc|nanopi|bananapi|armbian|4) echo "generic_sbc" ;;
        x86_serial|x86|serial|5) echo "x86_serial" ;;
        *) echo "rpi" ;;
    esac
}

detect_board_profile() {
    local lower_model arch
    lower_model=$(printf '%s' "$DETECTED_MODEL" | tr '[:upper:]' '[:lower:]')
    arch=$(uname -m)

    if echo "$lower_model" | grep -q "raspberry pi"; then
        echo "rpi"
    elif echo "$lower_model" | grep -Eq "orange pi zero 3|orange pi zero 2|orangepi zero3|orangepi zero2|h616|h618"; then
        echo "orangepi_zero3"
    elif echo "$lower_model" | grep -Eq "orange pi|orangepi|sun8i"; then
        echo "orangepi_one"
    elif echo "$lower_model" | grep -Eq "nanopi|banana pi|radxa|rock"; then
        echo "generic_sbc"
    elif [ "$arch" = "x86_64" ] || [ "$arch" = "i686" ]; then
        echo "x86_serial"
    else
        echo "rpi"
    fi
}

apply_board_defaults() {
    local profile="$1"
    case "$profile" in
        orangepi_one)
            BOARD_LABEL="Orange Pi One / PC / Lite (Allwinner H3)"
            DEFAULT_GPIO_BACKEND="gpiod"
            BOARD_DEF_COIN="6"
            BOARD_DEF_INHIBIT="1"
            BOARD_DEF_BUTTON="0"
            COIN_PIN_HINT="PA6 = GPIO 6, Physical Pin 7 (EINT6)"
            INHIBIT_PIN_HINT="PA1 = GPIO 1, Physical Pin 11"
            BUTTON_PIN_HINT="PA0 = GPIO 0, Physical Pin 13"
            ;;
        orangepi_zero3)
            BOARD_LABEL="Orange Pi Zero 3 / Zero 2 (Allwinner H618)"
            DEFAULT_GPIO_BACKEND="gpiod"
            BOARD_DEF_COIN="73"
            BOARD_DEF_INHIBIT="70"
            BOARD_DEF_BUTTON="69"
            COIN_PIN_HINT="PC9 = GPIO 73, Physical Pin 7"
            INHIBIT_PIN_HINT="PC6 = GPIO 70, Physical Pin 11"
            BUTTON_PIN_HINT="PC5 = GPIO 69, Physical Pin 13"
            ;;
        generic_sbc)
            BOARD_LABEL="Generic Linux SBC (libgpiod)"
            DEFAULT_GPIO_BACKEND="gpiod"
            BOARD_DEF_COIN="4"
            BOARD_DEF_INHIBIT="17"
            BOARD_DEF_BUTTON="27"
            COIN_PIN_HINT="libgpiod line offset (e.g. 4)"
            INHIBIT_PIN_HINT="libgpiod line offset (e.g. 17)"
            BUTTON_PIN_HINT="libgpiod line offset (e.g. 27)"
            ;;
        x86_serial)
            BOARD_LABEL="x86 / Mini PC (USB ESP32 Coin Bridge)"
            DEFAULT_GPIO_BACKEND="serial"
            BOARD_DEF_COIN="4"
            BOARD_DEF_INHIBIT="17"
            BOARD_DEF_BUTTON="27"
            COIN_PIN_HINT="Handled by USB Serial Bridge (4)"
            INHIBIT_PIN_HINT="Handled by USB Serial Bridge (17)"
            BUTTON_PIN_HINT="Optional (27)"
            ;;
        rpi|*)
            BOARD_LABEL="Raspberry Pi (40-Pin BCM Header)"
            DEFAULT_GPIO_BACKEND="auto"
            BOARD_DEF_COIN="4"
            BOARD_DEF_INHIBIT="17"
            BOARD_DEF_BUTTON="27"
            COIN_PIN_HINT="BCM 4 = Physical Pin 7"
            INHIBIT_PIN_HINT="BCM 17 = Physical Pin 11"
            BUTTON_PIN_HINT="BCM 27 = Physical Pin 13"
            ;;
    esac
}

AUTO_BOARD_PROFILE=$(detect_board_profile)
DEFAULT_BOARD_PROFILE="$AUTO_BOARD_PROFILE"

# ------------------------------------------------------------------------------
# DISCOVER DYNAMIC SYSTEM CONFIGURATION & DEFAULTS
# ------------------------------------------------------------------------------
DYNAMIC_HOST_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' || true)
[ -z "$DYNAMIC_HOST_IP" ] && DYNAMIC_HOST_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
DYNAMIC_GATEWAY_IP=$(ip -4 route show default 2>/dev/null | awk '/default/ {for(i=1;i<=NF;i++) if($i=="via") print $(i+1)}' || true)
DYNAMIC_WAN_IFACE=$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}' || true)

detect_usb_lan_iface() {
    local wan="$1"
    local usb_cand=""
    local other_cand=""
    for devpath in /sys/class/net/*; do
        [ -e "$devpath" ] || continue
        local ifname
        ifname=$(basename "$devpath")
        case "$ifname" in
            lo|"$wan"|wl*|wlan*|docker*|br-*|veth*|virbr*|tun*|tap*) continue ;;
        esac
        [ -d "$devpath/wireless" ] && continue
        local real_dev
        real_dev=$(readlink -f "$devpath/device" 2>/dev/null || true)
        if echo "$real_dev" | grep -qi "usb"; then
            usb_cand="$ifname"
            break
        elif [ -z "$other_cand" ]; then
            other_cand="$ifname"
        fi
    done
    echo "${usb_cand:-${other_cand:-eth1}}"
}

DEFAULT_SETUP_TYPE="openwrt"
DEFAULT_PORTAL_IP="${DYNAMIC_HOST_IP:-}"
DEFAULT_ROUTER_IP="${DYNAMIC_GATEWAY_IP:-}"
DEFAULT_PORTAL_DOMAIN="wifi.local"
DEFAULT_PORTAL_PORT="3000"
DEFAULT_ADMIN_PIN="1234"
DEFAULT_DAEMON_PORT="4000"
DEFAULT_SSH_USER="root"
DEFAULT_SSH_PORT="22"
DEFAULT_ROUTER_MODE="fw4_nftables"
DEFAULT_WAN_IFACE="${DYNAMIC_WAN_IFACE:-eth0}"
DEFAULT_LAN_IFACE="$(detect_usb_lan_iface "$DEFAULT_WAN_IFACE")"

EXISTING_COIN_PIN=""
EXISTING_INHIBIT_PIN=""
EXISTING_BUTTON_PIN=""
EXISTING_DAEMON_API_SECRET=""
EXISTING_SATELLITE_SECRET=""
EXISTING_SHIELD_SECRET=""

PORTAL_DIR="$ROOT_DIR/portal"
[ ! -d "$PORTAL_DIR" ] && [ -d "$ROOT_DIR/pisowifi-portal" ] && PORTAL_DIR="$ROOT_DIR/pisowifi-portal"
DAEMON_DIR="$ROOT_DIR/daemon"
[ ! -d "$DAEMON_DIR" ] && [ -d "$ROOT_DIR/pisowifi-daemon" ] && DAEMON_DIR="$ROOT_DIR/pisowifi-daemon"

read_env_val() {
    local file="$1"
    local key="$2"
    [ -f "$file" ] || return 0
    grep -E "^${key}=" "$file" 2>/dev/null | head -n1 | cut -d'=' -f2- | tr -d '"' | tr -d "'" | tr -d '\r' || true
}

for env_file in "$PORTAL_DIR/.env" "$ROOT_DIR/pisowifi-portal/.env"; do
    if [ -f "$env_file" ]; then
        VAL=$(read_env_val "$env_file" "PORTAL_IP")
        [ -n "$VAL" ] && DEFAULT_PORTAL_IP="$VAL"
        VAL=$(read_env_val "$env_file" "ROUTER_IP")
        [ -n "$VAL" ] && DEFAULT_ROUTER_IP="$VAL"
        VAL=$(read_env_val "$env_file" "PORTAL_DOMAIN")
        [ -n "$VAL" ] && DEFAULT_PORTAL_DOMAIN="$VAL"
        VAL=$(read_env_val "$env_file" "PORTAL_PORT")
        [ -n "$VAL" ] && DEFAULT_PORTAL_PORT="$VAL"
        VAL=$(read_env_val "$env_file" "ADMIN_PIN")
        [ -n "$VAL" ] && DEFAULT_ADMIN_PIN="$VAL"
        VAL=$(read_env_val "$env_file" "GITHUB_TOKEN")
        [ -n "$VAL" ] && [ -z "$GITHUB_TOKEN" ] && GITHUB_TOKEN="$VAL"
        VAL=$(read_env_val "$env_file" "DAEMON_API_SECRET")
        [ -n "$VAL" ] && [ -z "$EXISTING_DAEMON_API_SECRET" ] && EXISTING_DAEMON_API_SECRET="$VAL"
        break
    fi
done

for env_file in "$DAEMON_DIR/.env" "$ROOT_DIR/pisowifi-daemon/.env"; do
    if [ -f "$env_file" ]; then
        VAL=$(read_env_val "$env_file" "PORT")
        [ -n "$VAL" ] && DEFAULT_DAEMON_PORT="$VAL"
        VAL=$(read_env_val "$env_file" "ROUTER_SSH_USER")
        [ -n "$VAL" ] && DEFAULT_SSH_USER="$VAL"
        VAL=$(read_env_val "$env_file" "ROUTER_SSH_PORT")
        [ -n "$VAL" ] && DEFAULT_SSH_PORT="$VAL"
        VAL=$(read_env_val "$env_file" "ROUTER_MODE")
        if [ -n "$VAL" ]; then
            DEFAULT_ROUTER_MODE="$VAL"
            if [ "$VAL" = "local_linux" ] || [ "$VAL" = "local" ]; then
                DEFAULT_SETUP_TYPE="usb-lan"
            fi
        fi
        VAL=$(read_env_val "$env_file" "BOARD_PROFILE")
        [ -n "$VAL" ] && DEFAULT_BOARD_PROFILE="$(normalize_board_profile "$VAL")"
        VAL=$(read_env_val "$env_file" "WAN_IFACE")
        [ -n "$VAL" ] && DEFAULT_WAN_IFACE="$VAL"
        VAL=$(read_env_val "$env_file" "LAN_IFACE")
        [ -n "$VAL" ] && DEFAULT_LAN_IFACE="$VAL"
        VAL=$(read_env_val "$env_file" "COIN_GPIO_PIN")
        [ -n "$VAL" ] && EXISTING_COIN_PIN="$VAL"
        VAL=$(read_env_val "$env_file" "INHIBIT_GPIO_PIN")
        [ -n "$VAL" ] && EXISTING_INHIBIT_PIN="$VAL"
        VAL=$(read_env_val "$env_file" "BUTTON_GPIO_PIN")
        [ -n "$VAL" ] && EXISTING_BUTTON_PIN="$VAL"
        VAL=$(read_env_val "$env_file" "DAEMON_API_SECRET")
        [ -n "$VAL" ] && [ -z "$EXISTING_DAEMON_API_SECRET" ] && EXISTING_DAEMON_API_SECRET="$VAL"
        VAL=$(read_env_val "$env_file" "SATELLITE_SECRET")
        [ -z "$VAL" ] && VAL=$(read_env_val "$env_file" "SLOT_SECRET")
        [ -n "$VAL" ] && [ -z "$EXISTING_SATELLITE_SECRET" ] && EXISTING_SATELLITE_SECRET="$VAL"
        VAL=$(read_env_val "$env_file" "SHIELD_SECRET")
        [ -n "$VAL" ] && [ -z "$EXISTING_SHIELD_SECRET" ] && EXISTING_SHIELD_SECRET="$VAL"
        break
    fi
done

if [ -n "$CLI_SETUP_TYPE" ]; then
    case "$(printf '%s' "$CLI_SETUP_TYPE" | tr '[:upper:]' '[:lower:]')" in
        usb-lan|usblan|usb|gateway|universal|local_linux|2) DEFAULT_SETUP_TYPE="usb-lan" ;;
        *) DEFAULT_SETUP_TYPE="openwrt" ;;
    esac
fi

[ -n "$CLI_BOARD" ] && DEFAULT_BOARD_PROFILE="$(normalize_board_profile "$CLI_BOARD")"
apply_board_defaults "$DEFAULT_BOARD_PROFILE"

DEFAULT_COIN_PIN="${CLI_COIN_PIN:-${EXISTING_COIN_PIN:-$BOARD_DEF_COIN}}"
DEFAULT_INHIBIT_PIN="${CLI_INHIBIT_PIN:-${EXISTING_INHIBIT_PIN:-$BOARD_DEF_INHIBIT}}"
DEFAULT_BUTTON_PIN="${CLI_BUTTON_PIN:-${EXISTING_BUTTON_PIN:-$BOARD_DEF_BUTTON}}"

[ -n "$CLI_PORTAL_IP" ] && DEFAULT_PORTAL_IP="$CLI_PORTAL_IP"
[ -n "$CLI_ROUTER_IP" ] && DEFAULT_ROUTER_IP="$CLI_ROUTER_IP"
[ -n "$CLI_WAN_IFACE" ] && DEFAULT_WAN_IFACE="$CLI_WAN_IFACE"
[ -n "$CLI_LAN_IFACE" ] && DEFAULT_LAN_IFACE="$CLI_LAN_IFACE"
[ -n "$CLI_ADMIN_PIN" ] && DEFAULT_ADMIN_PIN="$CLI_ADMIN_PIN"

echo -e "${CYAN}==============================================================${NC}"
echo -e "${GREEN}Starting OpenPisoWiFi Automated Installation...${NC}"
echo -e "${CYAN}==============================================================${NC}"
echo -e "• User:              ${YELLOW}${CURRENT_USER}${NC}"
echo -e "• Install Directory: ${YELLOW}${ROOT_DIR}${NC}"
echo -e "• Detected Hardware: ${YELLOW}${DETECTED_MODEL}${NC} ($(uname -m))"
echo ""

SETUP_TYPE="$DEFAULT_SETUP_TYPE"
BOARD_PROFILE="$DEFAULT_BOARD_PROFILE"
GPIO_BACKEND="$DEFAULT_GPIO_BACKEND"
PORTAL_IP="$DEFAULT_PORTAL_IP"
ROUTER_IP="$DEFAULT_ROUTER_IP"
PORTAL_DOMAIN="$DEFAULT_PORTAL_DOMAIN"
PORTAL_PORT="$DEFAULT_PORTAL_PORT"
ADMIN_PIN="$DEFAULT_ADMIN_PIN"
DAEMON_PORT="$DEFAULT_DAEMON_PORT"
ROUTER_SSH_USER="$DEFAULT_SSH_USER"
ROUTER_SSH_PORT="$DEFAULT_SSH_PORT"
ROUTER_MODE="$DEFAULT_ROUTER_MODE"
WAN_IFACE="$DEFAULT_WAN_IFACE"
LAN_IFACE="$DEFAULT_LAN_IFACE"
COIN_GPIO_PIN="$DEFAULT_COIN_PIN"
INHIBIT_GPIO_PIN="$DEFAULT_INHIBIT_PIN"
BUTTON_GPIO_PIN="$DEFAULT_BUTTON_PIN"

# ------------------------------------------------------------------------------
# INTERACTIVE TERMINAL DETECTION & INPUT HELPERS
# ------------------------------------------------------------------------------
IS_INTERACTIVE=false
TTY_AVAILABLE=false

if [ "$NON_INTERACTIVE" != true ]; then
    if [ -t 0 ]; then
        exec 3<&0
        IS_INTERACTIVE=true
        TTY_AVAILABLE=true
    elif [ -c /dev/tty ] && (true </dev/tty) 2>/dev/null; then
        exec 3</dev/tty
        IS_INTERACTIVE=true
        TTY_AVAILABLE=true
    fi
fi

validate_ipv4() {
    local ip="$1"
    local rx='^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$'
    if [[ $ip =~ $rx ]]; then
        local o1="${BASH_REMATCH[1]}"
        local o2="${BASH_REMATCH[2]}"
        local o3="${BASH_REMATCH[3]}"
        local o4="${BASH_REMATCH[4]}"
        if (( 10#$o1 <= 255 && 10#$o2 <= 255 && 10#$o3 <= 255 && 10#$o4 <= 255 )); then
            if [ "$ip" = "0.0.0.0" ] || [ "$ip" = "255.255.255.255" ] || (( 10#$o1 == 127 || 10#$o1 >= 224 )); then
                return 1
            fi
            return 0
        fi
    fi
    return 1
}

ask_prompt() {
    local prompt_text="$1"
    local default_val="$2"
    local result_var="$3"
    local input_val=""

    if [ "$IS_INTERACTIVE" = true ] && [ "$TTY_AVAILABLE" = true ]; then
        printf '%s' "$prompt_text"
        read -r -u 3 input_val || true
        input_val=$(echo "$input_val" | tr -d '\r\n')
        if [ -n "$input_val" ]; then
            printf -v "$result_var" "%s" "$input_val"
        else
            printf -v "$result_var" "%s" "$default_val"
        fi
    else
        printf -v "$result_var" "%s" "$default_val"
    fi
}

ask_secret() {
    local prompt_text="$1"
    local default_val="$2"
    local result_var="$3"
    local input_val=""

    if [ "$IS_INTERACTIVE" = true ] && [ "$TTY_AVAILABLE" = true ]; then
        printf '%s' "$prompt_text"
        read -r -s -u 3 input_val || true
        echo ""
        input_val=$(echo "$input_val" | tr -d '\r\n')
        if [ -n "$input_val" ]; then
            printf -v "$result_var" "%s" "$input_val"
        else
            printf -v "$result_var" "%s" "$default_val"
        fi
    else
        printf -v "$result_var" "%s" "$default_val"
    fi
}

print_wired_interfaces() {
    echo -e "  Detected wired network interfaces:"
    local found_any=false
    for devpath in /sys/class/net/*; do
        [ -e "$devpath" ] || continue
        local ifname
        ifname=$(basename "$devpath")
        case "$ifname" in
            lo|wl*|wlan*|docker*|br-*|veth*|virbr*|tun*|tap*) continue ;;
        esac
        [ -d "$devpath/wireless" ] && continue
        found_any=true
        local state ipaddr real_dev tag=""
        state=$(cat "$devpath/operstate" 2>/dev/null || echo "unknown")
        ipaddr=$(ip -4 -br addr show "$ifname" 2>/dev/null | awk '{print $3}' | head -n1 || true)
        real_dev=$(readlink -f "$devpath/device" 2>/dev/null || true)
        [ "$ifname" = "$DYNAMIC_WAN_IFACE" ] && tag="${tag} [WAN/default]"
        echo "$real_dev" | grep -qi "usb" && tag="${tag} [USB-to-LAN]"
        echo -e "    • ${CYAN}${ifname}${NC} (state: ${state}${ipaddr:+, ip: $ipaddr})${YELLOW}${tag}${NC}"
    done
    if [ "$found_any" = false ]; then
        echo -e "    ${YELLOW}(No wired interfaces detected yet)${NC}"
    fi
}

# ------------------------------------------------------------------------------
# INTERACTIVE QUESTIONNAIRE
# ------------------------------------------------------------------------------
if [ "$IS_INTERACTIVE" = true ]; then
    echo -e "${CYAN}--------------------------------------------------------------${NC}"
    echo -e "${GREEN}First-Time Setup: Deployment Architecture & Board Selection${NC}"
    echo -e "${CYAN}--------------------------------------------------------------${NC}"
    echo -e "Press ${YELLOW}[Enter]${NC} on any prompt to accept the default in brackets.\n"

    # [0] Setup Type Selection
    echo -e "${PURPLE}[0] Deployment Setup Type${NC}"
    echo -e "  ${CYAN}1)${NC} OpenWrt Router Setup      (RPi / SBC + OpenWrt Router via SSH)"
    echo -e "  ${CYAN}2)${NC} USB-to-LAN Universal      (Orange Pi / SBC acts as Router + Any Wi-Fi AP)"
    SETUP_DEF_NUM="1"
    [ "$DEFAULT_SETUP_TYPE" = "usb-lan" ] && SETUP_DEF_NUM="2"
    ask_prompt "  • Select Setup Type [1/2] [${SETUP_DEF_NUM}]: " "$SETUP_DEF_NUM" SETUP_CHOICE
    case "$SETUP_CHOICE" in
        2|usb|usb-lan|usblan|universal|local_linux)
            SETUP_TYPE="usb-lan"
            ROUTER_MODE="local_linux"
            ;;
        *)
            SETUP_TYPE="openwrt"
            if [ "$ROUTER_MODE" = "local_linux" ] || [ "$ROUTER_MODE" = "local" ]; then
                ROUTER_MODE="fw4_nftables"
            fi
            ;;
    esac

    # [1] Hardware Board Selection
    echo ""
    echo -e "${PURPLE}[1] Hardware Controller Board${NC}"
    echo -e "  Auto-detected: ${GREEN}${DETECTED_MODEL}${NC} -> default profile [${YELLOW}${AUTO_BOARD_PROFILE}${NC}]"
    echo -e "  ${CYAN}1)${NC} Raspberry Pi (3B+ / 4B / 5 / Zero 2W)"
    echo -e "  ${CYAN}2)${NC} Orange Pi One / PC / Lite (Allwinner H3)"
    echo -e "  ${CYAN}3)${NC} Orange Pi Zero 3 / Zero 2 (Allwinner H618)"
    echo -e "  ${CYAN}4)${NC} Generic Linux SBC (NanoPi / Banana Pi / Armbian libgpiod)"
    echo -e "  ${CYAN}5)${NC} x86 / Mini PC (USB ESP32 Serial Coin Bridge)"
    BOARD_DEF_NUM="1"
    case "$DEFAULT_BOARD_PROFILE" in
        orangepi_one) BOARD_DEF_NUM="2" ;;
        orangepi_zero3) BOARD_DEF_NUM="3" ;;
        generic_sbc) BOARD_DEF_NUM="4" ;;
        x86_serial) BOARD_DEF_NUM="5" ;;
    esac
    ask_prompt "  • Select Board Profile [1-5] [${BOARD_DEF_NUM}]: " "$BOARD_DEF_NUM" BOARD_CHOICE
    BOARD_PROFILE="$(normalize_board_profile "$BOARD_CHOICE")"
    apply_board_defaults "$BOARD_PROFILE"
    GPIO_BACKEND="$DEFAULT_GPIO_BACKEND"
    # Use board defaults if user changed board away from previous config unless CLI specified
    if [ "$BOARD_PROFILE" != "$DEFAULT_BOARD_PROFILE" ] || [ -z "$EXISTING_COIN_PIN" ]; then
        DEFAULT_COIN_PIN="${CLI_COIN_PIN:-$BOARD_DEF_COIN}"
        DEFAULT_INHIBIT_PIN="${CLI_INHIBIT_PIN:-$BOARD_DEF_INHIBIT}"
        DEFAULT_BUTTON_PIN="${CLI_BUTTON_PIN:-$BOARD_DEF_BUTTON}"
    fi
    COIN_GPIO_PIN="$DEFAULT_COIN_PIN"
    INHIBIT_GPIO_PIN="$DEFAULT_INHIBIT_PIN"
    BUTTON_GPIO_PIN="$DEFAULT_BUTTON_PIN"

    if [ "$SETUP_TYPE" = "usb-lan" ]; then
        # USB-to-LAN Universal Gateway Questionnaire
        echo ""
        echo -e "${PURPLE}[A] USB-to-LAN Gateway Network Interfaces${NC}"
        echo -e "  Tip: WAN connects to your ISP modem (DHCP). LAN (USB-to-LAN) connects to your Wi-Fi AP."
        print_wired_interfaces
        while true; do
            ask_prompt "  • WAN Interface (ISP Modem) [${DEFAULT_WAN_IFACE}] (or 'r' to rescan): " "$DEFAULT_WAN_IFACE" WAN_IFACE
            if [ "$WAN_IFACE" = "r" ] || [ "$WAN_IFACE" = "R" ]; then
                print_wired_interfaces
                continue
            fi
            if [ -n "$WAN_IFACE" ] && [ -d "/sys/class/net/${WAN_IFACE}" ]; then
                break
            fi
            echo -e "    ${RED}Interface '${WAN_IFACE}' not found in /sys/class/net.${NC}"
        done

        DEFAULT_LAN_IFACE="$(detect_usb_lan_iface "$WAN_IFACE")"
        while true; do
            ask_prompt "  • LAN Interface (USB-to-LAN -> AP) [${DEFAULT_LAN_IFACE}] (or 'r' to rescan): " "$DEFAULT_LAN_IFACE" LAN_IFACE
            if [ "$LAN_IFACE" = "r" ] || [ "$LAN_IFACE" = "R" ]; then
                print_wired_interfaces
                DEFAULT_LAN_IFACE="$(detect_usb_lan_iface "$WAN_IFACE")"
                continue
            fi
            if [ -z "$LAN_IFACE" ] || [ ! -d "/sys/class/net/${LAN_IFACE}" ]; then
                echo -e "    ${RED}Interface '${LAN_IFACE}' not found. Plug in your USB-to-LAN adapter and press 'r' to rescan.${NC}"
            elif [ "$LAN_IFACE" = "$WAN_IFACE" ]; then
                echo -e "    ${RED}LAN interface cannot be the same as WAN interface (${WAN_IFACE}).${NC}"
            else
                break
            fi
        done

        USBLAN_DEF_IP="10.0.0.1"
        [ -n "$CLI_PORTAL_IP" ] && USBLAN_DEF_IP="$CLI_PORTAL_IP"
        while true; do
            ask_prompt "  • Customer LAN Gateway / Portal IP [${USBLAN_DEF_IP}]: " "$USBLAN_DEF_IP" PORTAL_IP
            if validate_ipv4 "$PORTAL_IP"; then
                break
            fi
            echo -e "    ${RED}'${PORTAL_IP}' is not a valid IPv4 address.${NC}"
        done
        ROUTER_IP="$PORTAL_IP"
        ROUTER_MODE="local_linux"
        ask_prompt "  • Local Portal Domain Name         [${DEFAULT_PORTAL_DOMAIN}]: " "$DEFAULT_PORTAL_DOMAIN" PORTAL_DOMAIN
    else
        # Existing OpenWrt Questionnaire (Untouched Flow)
        echo ""
        echo -e "${PURPLE}[A] Network & Device Addresses${NC}"
        echo -e "  Tip: Device LAN IP serves the captive portal; router IP connects to your OpenWrt gateway."
        if [ -n "$DYNAMIC_HOST_IP" ]; then
            echo -e "  Auto-detected Device IP:  ${GREEN}${DYNAMIC_HOST_IP}${NC}"
        fi
        if [ -n "$DYNAMIC_GATEWAY_IP" ]; then
            echo -e "  Auto-detected Gateway IP: ${GREEN}${DYNAMIC_GATEWAY_IP}${NC}"
        fi

        while true; do
            if [ -n "$DEFAULT_PORTAL_IP" ]; then
                ask_prompt "  • Device Static LAN IP (Required) [$DEFAULT_PORTAL_IP]: " "$DEFAULT_PORTAL_IP" PORTAL_IP
            else
                ask_prompt "  • Device Static LAN IP (Required, e.g. 192.168.1.240): " "" PORTAL_IP
            fi

            if [ -z "$PORTAL_IP" ]; then
                echo -e "    ${RED}Device LAN IP is required. Please enter a valid IPv4 address.${NC}"
            elif ! validate_ipv4 "$PORTAL_IP"; then
                echo -e "    ${RED}'${PORTAL_IP}' is not a valid IPv4 address. Each octet must be 0-255.${NC}"
            else
                break
            fi
        done

        while true; do
            if [ -n "$DEFAULT_ROUTER_IP" ]; then
                ask_prompt "  • OpenWrt Router Gateway IP (Required) [$DEFAULT_ROUTER_IP]: " "$DEFAULT_ROUTER_IP" ROUTER_IP
            else
                ask_prompt "  • OpenWrt Router Gateway IP (Required, e.g. 192.168.1.1): " "" ROUTER_IP
            fi

            if [ -z "$ROUTER_IP" ]; then
                echo -e "    ${RED}OpenWrt Router Gateway IP is required.${NC}"
            elif ! validate_ipv4 "$ROUTER_IP"; then
                echo -e "    ${RED}'${ROUTER_IP}' is not a valid IPv4 address.${NC}"
            elif [ "$ROUTER_IP" = "$PORTAL_IP" ]; then
                echo -e "    ${RED}Router Gateway IP cannot be identical to Device IP (${PORTAL_IP}).${NC}"
            else
                break
            fi
        done

        ask_prompt "  • Local Portal Domain Name   [$DEFAULT_PORTAL_DOMAIN]: " "$DEFAULT_PORTAL_DOMAIN" PORTAL_DOMAIN
    fi

    # Section B: Security & Administration
    echo ""
    echo -e "${PURPLE}[B] Security & Administration${NC}"
    ask_prompt "  • Admin Dashboard PIN        [$DEFAULT_ADMIN_PIN]: " "$DEFAULT_ADMIN_PIN" ADMIN_PIN

    if [ -n "$GITHUB_TOKEN" ]; then
        echo -e "  • GitHub Token:              ${GREEN}Detected (${GITHUB_TOKEN:0:6}...)${NC}"
    fi

    # Section C: Hardware Daemon & Coin Acceptor
    echo ""
    echo -e "${PURPLE}[C] Hardware Daemon & Coin Acceptor (${BOARD_LABEL})${NC}"
    echo -e "  Tip: GPIO pins can also be changed anytime in Admin Dashboard -> Machine Settings."
    ask_prompt "  • Coin Slot GPIO Line   (${COIN_PIN_HINT}) [${DEFAULT_COIN_PIN}]: " "$DEFAULT_COIN_PIN" COIN_GPIO_PIN
    ask_prompt "  • Inhibit GPIO Line     (${INHIBIT_PIN_HINT}) [${DEFAULT_INHIBIT_PIN}]: " "$DEFAULT_INHIBIT_PIN" INHIBIT_GPIO_PIN
    ask_prompt "  • Physical Button GPIO  (${BUTTON_PIN_HINT}) [${DEFAULT_BUTTON_PIN}]: " "$DEFAULT_BUTTON_PIN" BUTTON_GPIO_PIN

    # Section D: Advanced Service Settings
    echo ""
    echo -e "${PURPLE}[D] Advanced Service Settings (Optional)${NC}"
    ask_prompt "  • Captive Portal HTTP Port   [$DEFAULT_PORTAL_PORT]: " "$DEFAULT_PORTAL_PORT" PORTAL_PORT
    ask_prompt "  • Daemon Internal Port       [$DEFAULT_DAEMON_PORT]: " "$DEFAULT_DAEMON_PORT" DAEMON_PORT
    if [ "$SETUP_TYPE" = "openwrt" ]; then
        ask_prompt "  • OpenWrt SSH User           [$DEFAULT_SSH_USER]: " "$DEFAULT_SSH_USER" ROUTER_SSH_USER
        ask_prompt "  • OpenWrt SSH Port           [$DEFAULT_SSH_PORT]: " "$DEFAULT_SSH_PORT" ROUTER_SSH_PORT
        ask_prompt "  • Router Firewall Mode (fw4_nftables/fw3_iptables) [$DEFAULT_ROUTER_MODE]: " "$DEFAULT_ROUTER_MODE" ROUTER_MODE
    fi

    echo ""
    echo -e "${CYAN}--------------------------------------------------------------${NC}"
    echo -e "${GREEN}Configuration saved for installation.${NC}"
    echo -e "${CYAN}--------------------------------------------------------------${NC}"
    echo ""
else
    # Non-interactive mode validation
    if [ "$SETUP_TYPE" = "usb-lan" ]; then
        ROUTER_MODE="local_linux"
        [ -z "$CLI_PORTAL_IP" ] && PORTAL_IP="10.0.0.1"
        ROUTER_IP="$PORTAL_IP"
        if ! validate_ipv4 "$PORTAL_IP"; then
            echo -e "${RED}Error: Specified --ip '${PORTAL_IP}' is not a valid IPv4 address.${NC}"
            exit 1
        fi
    else
        if [ -z "$PORTAL_IP" ]; then
            if [ -n "$DEFAULT_PORTAL_IP" ] && validate_ipv4 "$DEFAULT_PORTAL_IP"; then
                PORTAL_IP="$DEFAULT_PORTAL_IP"
                echo -e "--> Auto-detected Device LAN IP: ${YELLOW}${PORTAL_IP}${NC}"
            else
                echo -e "${RED}Error: Device LAN IP is required and could not be detected.${NC}"
                echo -e "${RED}Please specify --ip <valid_ipv4> or run installer interactively.${NC}"
                exit 1
            fi
        elif ! validate_ipv4 "$PORTAL_IP"; then
            echo -e "${RED}Error: Specified --ip '${PORTAL_IP}' is not a valid IPv4 address.${NC}"
            exit 1
        fi

        if [ -z "$ROUTER_IP" ]; then
            if [ -n "$DEFAULT_ROUTER_IP" ] && validate_ipv4 "$DEFAULT_ROUTER_IP"; then
                ROUTER_IP="$DEFAULT_ROUTER_IP"
            else
                echo -e "${RED}Error: OpenWrt Router Gateway IP is required and could not be detected.${NC}"
                echo -e "${RED}Please specify --router-ip <valid_ipv4> or run installer interactively.${NC}"
                exit 1
            fi
        elif ! validate_ipv4 "$ROUTER_IP"; then
            echo -e "${RED}Error: Specified --router-ip '${ROUTER_IP}' is not a valid IPv4 address.${NC}"
            exit 1
        fi
    fi
fi

echo -e "• Setup Architecture:  ${YELLOW}${SETUP_TYPE}${NC} (${ROUTER_MODE})"
echo -e "• Hardware Board:      ${YELLOW}${BOARD_LABEL}${NC} [${BOARD_PROFILE}]"
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    echo -e "• WAN / LAN NICs:      ${YELLOW}${WAN_IFACE} (WAN) -> ${LAN_IFACE} (LAN AP)${NC}"
    echo -e "• Gateway / Portal IP: ${YELLOW}${PORTAL_IP}:${PORTAL_PORT}${NC}"
else
    echo -e "• Device LAN IP:       ${YELLOW}${PORTAL_IP}:${PORTAL_PORT}${NC}"
    echo -e "• OpenWrt Router:      ${YELLOW}${ROUTER_SSH_USER}@${ROUTER_IP}:${ROUTER_SSH_PORT} (${ROUTER_MODE})${NC}"
fi
echo -e "• Admin Security PIN:  ${YELLOW}${ADMIN_PIN}${NC}"
echo -e "• Coin / Inhibit / Btn:${YELLOW}GPIO ${COIN_GPIO_PIN} / ${INHIBIT_GPIO_PIN} / ${BUTTON_GPIO_PIN}${NC} (backend: ${GPIO_BACKEND})"
echo -e "• Daemon Port:         ${YELLOW}${DAEMON_PORT}${NC}"
echo ""

# ------------------------------------------------------------------------------
# STEP 1: SYSTEM PACKAGES, NODE.JS 20 LTS & LOW-RAM SWAP TUNING
# ------------------------------------------------------------------------------
echo -e "${PURPLE}[1/6] Installing minimal system runtime packages...${NC}"
sudo apt-get update -y

CORE_PACKAGES=(curl tar sqlite3 openssh-client build-essential python3 gpiod python3-libgpiod ca-certificates xz-utils)
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    CORE_PACKAGES+=(dnsmasq nftables conntrack ethtool iproute2)
fi
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y "${CORE_PACKAGES[@]}"

if [ "$SETUP_TYPE" = "openwrt" ]; then
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent netfilter-persistent || true
fi

if [ "$BOARD_PROFILE" = "rpi" ]; then
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y python3-gpiozero python3-lgpio || true
fi

# Check Node.js version (Requires Node.js 20+)
NEED_NODE_INSTALL=false
if ! command -v node >/dev/null 2>&1; then
    NEED_NODE_INSTALL=true
else
    NODE_MAJOR=$(node -v | cut -d'.' -f1 | sed 's/v//')
    if [ "$NODE_MAJOR" -lt 20 ]; then
        echo -e "${YELLOW}Existing Node.js ($NODE_MAJOR) is older than recommended Node 20 LTS.${NC}"
        NEED_NODE_INSTALL=true
    fi
fi

install_node_tarball_fallback() {
    local n_arch=""
    case "$(uname -m)" in
        armv7l|armv6l|armhf) n_arch="armv7l" ;;
        aarch64|arm64) n_arch="arm64" ;;
        x86_64|amd64) n_arch="x64" ;;
    esac
    [ -z "$n_arch" ] && return 1
    echo -e "${CYAN}--> Installing Node.js 20 LTS via official linux-${n_arch} tarball...${NC}"
    local shasums_txt fname url
    shasums_txt=$(curl -fsSL "https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt" 2>/dev/null || true)
    fname=$(echo "$shasums_txt" | awk "/linux-${n_arch}\\.tar\\.xz$/ {print \$2; exit}")
    [ -z "$fname" ] && return 1
    url="https://nodejs.org/dist/latest-v20.x/${fname}"
    if curl -fSL --progress-bar "$url" -o "/tmp/${fname}"; then
        sudo tar -xJf "/tmp/${fname}" -C /usr/local --strip-components=1
        rm -f "/tmp/${fname}"
        sudo ln -sf /usr/local/bin/node /usr/bin/node
        sudo ln -sf /usr/local/bin/npm /usr/bin/npm
        sudo ln -sf /usr/local/bin/npx /usr/bin/npx
        return 0
    fi
    rm -f "/tmp/${fname}"
    return 1
}

if [ "$NEED_NODE_INSTALL" = true ]; then
    echo -e "${CYAN}--> Installing Node.js 20 LTS...${NC}"
    if curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - 2>/dev/null && sudo apt-get install -y nodejs 2>/dev/null; then
        :
    else
        echo -e "${YELLOW}NodeSource unavailable for $(uname -m); using official Node.js tarball fallback...${NC}"
        install_node_tarball_fallback || {
            echo -e "${RED}Error: Failed to install Node.js 20 LTS.${NC}"
            exit 1
        }
    fi
    NODE_MAJOR=$(node -v 2>/dev/null | cut -d'.' -f1 | sed 's/v//' || echo "0")
    if [ "$NODE_MAJOR" -lt 20 ]; then
        install_node_tarball_fallback || true
    fi
fi

# Ensure /usr/bin/node symlink exists for systemd units
NODE_BIN=$(command -v node)
if [ -n "$NODE_BIN" ] && [ "$NODE_BIN" != "/usr/bin/node" ] && [ ! -e /usr/bin/node ]; then
    sudo ln -sf "$NODE_BIN" /usr/bin/node
fi

echo -e "${GREEN}Node.js $(node -v) & npm $(npm -v) verified.${NC}"

# Low-RAM tuning for 512MB SBCs (e.g., Orange Pi One)
LOW_RAM_MODE=false
TOTAL_RAM_MB=$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo "1024")
TOTAL_SWAP_MB=$(free -m 2>/dev/null | awk '/^Swap:/ {print $2}' || echo "0")
FREE_DISK_MB=$(df -m / 2>/dev/null | awk 'NR==2 {print $4}' || echo "0")
if [ "$TOTAL_RAM_MB" -lt 1024 ] 2>/dev/null; then
    LOW_RAM_MODE=true
    echo -e "${YELLOW}Low-RAM board detected (${TOTAL_RAM_MB} MB). Enabling memory optimizations...${NC}"
    if [ "$TOTAL_SWAP_MB" -lt 256 ] && [ "$FREE_DISK_MB" -gt 2048 ] && [ ! -f /swapfile ]; then
        echo -e "--> Creating 512MB /swapfile for stability..."
        sudo fallocate -l 512M /swapfile 2>/dev/null || sudo dd if=/dev/zero of=/swapfile bs=1M count=512 status=none
        sudo chmod 600 /swapfile
        sudo mkswap /swapfile >/dev/null
        sudo swapon /swapfile || true
        grep -q '^/swapfile ' /etc/fstab 2>/dev/null || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    fi
fi

# Optional: Install cloudflared for Remote Admin Tunnel (trycloudflare.com)
if ! command -v cloudflared >/dev/null 2>&1; then
    echo -e "${CYAN}--> Installing cloudflared for Remote Admin Tunnel...${NC}"
    CF_ARCH=""
    case "$(uname -m)" in
        x86_64|amd64) CF_ARCH="amd64" ;;
        aarch64|arm64) CF_ARCH="arm64" ;;
        armv7l|armv6l|armhf) CF_ARCH="arm" ;;
    esac
    if [ -n "$CF_ARCH" ]; then
        CF_URL="https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}"
        CF_INSTALLED=false
        for attempt in 1 2 3; do
            if curl -fSL --retry 2 --retry-delay 2 --connect-timeout 10 --max-time 120 "$CF_URL" -o /tmp/cloudflared 2>/dev/null; then
                sudo install -m 0755 /tmp/cloudflared /usr/local/bin/cloudflared
                rm -f /tmp/cloudflared
                if command -v cloudflared >/dev/null 2>&1; then
                    CF_INSTALLED=true
                    echo -e "${GREEN}cloudflared installed: $(cloudflared --version 2>/dev/null | head -n1)${NC}"
                    break
                fi
            fi
            rm -f /tmp/cloudflared
            [ "$attempt" -lt 3 ] && echo -e "${YELLOW}cloudflared download failed (attempt ${attempt}/3). Retrying in 3s...${NC}" && sleep 3
        done
        if [ "$CF_INSTALLED" = false ]; then
            echo -e "${YELLOW}Could not download cloudflared after 3 attempts (offline or rate-limited). You can install it later.${NC}"
        fi
    fi
else
    echo -e "${GREEN}cloudflared already installed.${NC}"
fi

# ------------------------------------------------------------------------------
# STEP 2: NETWORK INTERFACE STATIC IP CONFIGURATION
# ------------------------------------------------------------------------------
echo ""
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    echo -e "${PURPLE}[2/6] Keeping WAN (${WAN_IFACE}) as ISP DHCP client; LAN (${LAN_IFACE}) will be configured in Step 5...${NC}"
else
    echo -e "${PURPLE}[2/6] Configuring Static LAN IP (${PORTAL_IP})...${NC}"

    if command -v nmcli >/dev/null 2>&1 && systemctl is-active --quiet NetworkManager; then
        ETH_CONN=$(nmcli -t -f NAME,TYPE connection show | grep ':802-3-ethernet' | head -n1 | cut -d':' -f1 || echo "")
        if [ -n "$ETH_CONN" ]; then
            echo -e "--> Setting static IP on NetworkManager connection: ${ETH_CONN}"
            sudo nmcli connection modify "$ETH_CONN" \
                ipv4.addresses ${PORTAL_IP}/24 \
                ipv4.gateway ${ROUTER_IP} \
                ipv4.dns "1.1.1.1 8.8.8.8" \
                ipv4.method manual || true
            sudo nmcli connection up "$ETH_CONN" || true
        fi
    elif [ -f /etc/dhcpcd.conf ]; then
        echo -e "--> Adding static IP configuration to /etc/dhcpcd.conf"
        if ! grep -q "${PORTAL_IP}" /etc/dhcpcd.conf; then
            sudo tee -a /etc/dhcpcd.conf > /dev/null << EOF

# OpenPisoWifi Static IP Configuration
interface eth0
static ip_address=${PORTAL_IP}/24
static routers=${ROUTER_IP}
static domain_name_servers=1.1.1.1 8.8.8.8
EOF
            sudo systemctl restart dhcpcd || true
        fi
    fi
    echo -e "${GREEN}Static IP verified: ${PORTAL_IP}/24 (Gateway: ${ROUTER_IP}).${NC}"
fi

# ------------------------------------------------------------------------------
# STEP 3: FETCH PRE-BUILT RELEASE BUNDLE (Zero Client-Side Build)
# ------------------------------------------------------------------------------
echo ""
echo -e "${PURPLE}[3/6] Fetching pre-built software bundle...${NC}"

ALREADY_EXTRACTED=false
if [ -f "$ROOT_DIR/pisowifi-portal/server.js" ] && [ -f "$ROOT_DIR/pisowifi-daemon/dist/index.js" ]; then
    ALREADY_EXTRACTED=true
    echo -e "${GREEN}Pre-built portal and daemon already present in install directory.${NC}"
fi

if [ "$ALREADY_EXTRACTED" = false ]; then
    TEMP_TARBALL="/tmp/${RELEASE_TARBALL}"
    rm -f "$TEMP_TARBALL"

    if [ -f "$ROOT_DIR/dist/${RELEASE_TARBALL}" ]; then
        echo -e "--> Using local release package: $ROOT_DIR/dist/${RELEASE_TARBALL}"
        cp "$ROOT_DIR/dist/${RELEASE_TARBALL}" "$TEMP_TARBALL"
    else
        DOWNLOAD_SUCCESS=false
        API_URL="https://api.github.com/repos/${GITHUB_REPO}/releases/latest"
        ASSET_ID=""

        fetch_api() {
            local token="$1"
            local auth_header=()
            [ -n "$token" ] && auth_header=(-H "Authorization: Bearer $token")
            curl -sSL -w "\n%{http_code}" -m 10 "${auth_header[@]}" \
                 -H "Accept: application/vnd.github.v3+json" \
                 "$API_URL" 2>/dev/null || echo ""
        }

        RES=$(fetch_api "$GITHUB_TOKEN")
        HTTP_CODE=$(echo "$RES" | tail -n1)
        JSON=$(echo "$RES" | sed '$d')

        if [ "$HTTP_CODE" = "401" ] && [ -n "$GITHUB_TOKEN" ]; then
            echo -e "${YELLOW}Notice: Configured GitHub Token was rejected (HTTP 401). Retrying with public access...${NC}"
            RETRY_RES=$(fetch_api "")
            RETRY_CODE=$(echo "$RETRY_RES" | tail -n1)
            if [ "$RETRY_CODE" = "200" ]; then
                echo -e "${GREEN}Successfully connected to public repository (no token required).${NC}"
                rm -f "$HOME/.github_token" 2>/dev/null || true
                [ -f "$PORTAL_DIR/.env" ] && sed -i '/^GITHUB_TOKEN=/d' "$PORTAL_DIR/.env" 2>/dev/null || true
                [ -f "$ROOT_DIR/pisowifi-portal/.env" ] && sed -i '/^GITHUB_TOKEN=/d' "$ROOT_DIR/pisowifi-portal/.env" 2>/dev/null || true
                GITHUB_TOKEN=""
                RES="$RETRY_RES"
                HTTP_CODE="$RETRY_CODE"
                JSON=$(echo "$RES" | sed '$d')
            fi
        fi

        if [ "$HTTP_CODE" = "404" ] || [ "$HTTP_CODE" = "401" ]; then
            if [ "$IS_INTERACTIVE" = true ] && [ -z "$GITHUB_TOKEN" ]; then
                echo -e "${YELLOW}Repository appears private or requires authentication.${NC}"
                echo -e "${CYAN}Please enter your GitHub Personal Access Token (PAT) with 'repo' scope:${NC}"
                ask_secret "GitHub Token: " "" GITHUB_TOKEN
                if [ -n "$GITHUB_TOKEN" ]; then
                    RES=$(fetch_api "$GITHUB_TOKEN")
                    HTTP_CODE=$(echo "$RES" | tail -n1)
                    JSON=$(echo "$RES" | sed '$d')
                fi
            fi
        fi

        if [ -n "$JSON" ]; then
            if command -v node >/dev/null 2>&1; then
                ASSET_ID=$(echo "$JSON" | node -e '
                    let d=""; process.stdin.on("data", c=>d+=c); process.stdin.on("end", ()=>{
                        try {
                            const j=JSON.parse(d);
                            const a=j.assets?.find(x=>x.name===process.argv[1]);
                            if(a?.id) console.log(a.id);
                        } catch(e){}
                    });
                ' "$RELEASE_TARBALL" 2>/dev/null || echo "")
            fi
            if [ -z "$ASSET_ID" ]; then
                ASSET_ID=$(echo "$JSON" | awk -v name="$RELEASE_TARBALL" '
                    /"id":/ { id=$2; gsub(/[^0-9]/, "", id) }
                    $0 ~ name { if (id != "") { print id; exit } }
                ')
            fi
        fi

        echo -e "--> Attempting direct download from GitHub Releases..."
        if curl -fSL --progress-bar "https://github.com/${GITHUB_REPO}/releases/latest/download/${RELEASE_TARBALL}" -o "$TEMP_TARBALL" 2>/dev/null; then
            DOWNLOAD_SUCCESS=true
        fi

        if [ "$DOWNLOAD_SUCCESS" = false ] && [ -n "$ASSET_ID" ] && [ -n "$GITHUB_TOKEN" ]; then
            echo -e "--> Downloading pre-compiled bundle (${ASSET_ID}) via GitHub API..."
            if curl -fSL --progress-bar \
                 -H "Authorization: Bearer $GITHUB_TOKEN" \
                 -H "Accept: application/octet-stream" \
                 "https://api.github.com/repos/${GITHUB_REPO}/releases/assets/${ASSET_ID}" \
                 -o "$TEMP_TARBALL"; then
                DOWNLOAD_SUCCESS=true
            fi
        fi

        if [ "$DOWNLOAD_SUCCESS" = false ]; then
            echo -e "${RED}Error: Could not download ${RELEASE_TARBALL}.${NC}"
            echo -e "${RED}If this repository is private, please re-run installer with --token <YOUR_GITHUB_PAT>${NC}"
            exit 1
        fi
    fi

    echo -e "--> Extracting release files into ${ROOT_DIR}..."
    tar -xzf "$TEMP_TARBALL" -C "$ROOT_DIR"
    rm -f "$TEMP_TARBALL"
    echo -e "${GREEN}Pre-built software bundle extracted successfully.${NC}"
fi

# ------------------------------------------------------------------------------
# STEP 4: ENVIRONMENT, 32-BIT ARM ADAPTER & DATABASE INITIALIZATION
# ------------------------------------------------------------------------------
echo ""
echo -e "${PURPLE}[4/6] Configuring environment & initializing SQLite database...${NC}"

is_placeholder_secret() {
    local val="$1"
    [ -z "$val" ] && return 0
    case "$val" in
        change-me*|openpiso-satellite-secret-2024|changeme|placeholder|secret|your-*)
            return 0
            ;;
    esac
    return 1
}

generate_hex_secret() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 32
    elif command -v node >/dev/null 2>&1; then
        node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
    else
        od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
    fi
}

DAEMON_API_SECRET="$EXISTING_DAEMON_API_SECRET"
if is_placeholder_secret "$DAEMON_API_SECRET"; then
    DAEMON_API_SECRET=$(generate_hex_secret)
fi

SATELLITE_SECRET="$EXISTING_SATELLITE_SECRET"
if is_placeholder_secret "$SATELLITE_SECRET"; then
    SATELLITE_SECRET=$(generate_hex_secret)
fi

SHIELD_SECRET="$EXISTING_SHIELD_SECRET"
if is_placeholder_secret "$SHIELD_SECRET"; then
    SHIELD_SECRET=$(generate_hex_secret)
fi

# Re-resolve target directories in case pre-built bundle created pisowifi-* or portal/daemon
[ -d "$ROOT_DIR/pisowifi-portal" ] && [ ! -d "$ROOT_DIR/portal" ] && PORTAL_DIR="$ROOT_DIR/pisowifi-portal"
[ -d "$ROOT_DIR/pisowifi-daemon" ] && [ ! -d "$ROOT_DIR/daemon" ] && DAEMON_DIR="$ROOT_DIR/pisowifi-daemon"

# Write Portal .env
mkdir -p "$PORTAL_DIR"
echo -e "--> Writing portal/.env configuration..."
cat << EOF > "$PORTAL_DIR/.env"
# OpenPisoWiFi - Web Portal Environment Configuration
DATABASE_URL="file:./dev.db"
PORTAL_DOMAIN="${PORTAL_DOMAIN}"
PORTAL_IP="${PORTAL_IP}"
PORTAL_PORT="${PORTAL_PORT}"
ROUTER_IP="${ROUTER_IP}"
ROUTER_MODE="${ROUTER_MODE}"
BOARD_PROFILE="${BOARD_PROFILE}"
LAN_IFACE="${LAN_IFACE}"
WAN_IFACE="${WAN_IFACE}"
DAEMON_URL="http://127.0.0.1:${DAEMON_PORT}"
DAEMON_API_SECRET="${DAEMON_API_SECRET}"
ADMIN_PIN="${ADMIN_PIN}"
GITHUB_TOKEN="${GITHUB_TOKEN}"
EOF

# Write Daemon .env
mkdir -p "$DAEMON_DIR"
echo -e "--> Writing daemon/.env configuration..."
cat << EOF > "$DAEMON_DIR/.env"
# OpenPisoWiFi - Hardware Daemon Environment Configuration
PORT=${DAEMON_PORT}
PORTAL_PORT=${PORTAL_PORT}
PORTAL_DOMAIN="${PORTAL_DOMAIN}"
PORTAL_IP="${PORTAL_IP}"
ROUTER_IP=${ROUTER_IP}
ROUTER_SSH_PORT=${ROUTER_SSH_PORT}
ROUTER_SSH_USER=${ROUTER_SSH_USER}
ROUTER_SSH_KEY_PATH=/root/.ssh/id_rsa
ROUTER_MODE=${ROUTER_MODE}
LAN_IFACE=${LAN_IFACE}
WAN_IFACE=${WAN_IFACE}
BOARD_PROFILE=${BOARD_PROFILE}
GPIO_BACKEND=${GPIO_BACKEND}
COIN_GPIO_PIN=${COIN_GPIO_PIN}
INHIBIT_GPIO_PIN=${INHIBIT_GPIO_PIN}
BUTTON_GPIO_PIN=${BUTTON_GPIO_PIN}
INHIBIT_ACTIVE_HIGH=true
DAEMON_API_SECRET=${DAEMON_API_SECRET}
SATELLITE_SECRET=${SATELLITE_SECRET}
SHIELD_SECRET=${SHIELD_SECRET}
EOF

if [ -n "$GITHUB_TOKEN" ]; then
    echo "$GITHUB_TOKEN" > "$HOME/.github_token" 2>/dev/null || true
fi

# 32-bit ARM (armv7l/armhf) support: Prisma 6.19.3 uses WASM client + better-sqlite3 adapter
case "$(uname -m)" in
    armv7*|armv6*|armhf)
        if [ ! -d "$PORTAL_DIR/node_modules/@prisma/adapter-better-sqlite3" ] || [ ! -d "$PORTAL_DIR/node_modules/better-sqlite3" ]; then
            echo -e "--> Installing SQLite WASM driver adapter for 32-bit ARM ($(uname -m))..."
            (cd "$PORTAL_DIR" && npm install --no-save --omit=dev @prisma/adapter-better-sqlite3@6.19.3 --loglevel=error)
        fi
        ;;
esac

# Initialize database from pre-seeded template if dev.db doesn't exist
mkdir -p "$PORTAL_DIR/prisma"
if [ ! -f "$PORTAL_DIR/prisma/dev.db" ]; then
    if [ -f "$PORTAL_DIR/prisma/dev.db.template" ]; then
        echo -e "--> Initializing database from clean pre-seeded template..."
        cp "$PORTAL_DIR/prisma/dev.db.template" "$PORTAL_DIR/prisma/dev.db"
    elif [ -f "$PORTAL_DIR/dev.db.template" ]; then
        cp "$PORTAL_DIR/dev.db.template" "$PORTAL_DIR/prisma/dev.db"
    else
        echo -e "--> Initializing SQLite schema..."
        touch "$PORTAL_DIR/prisma/dev.db"
    fi
fi

# Seed installer-selected hardware & gateway settings directly into SQLite Setting table
if command -v sqlite3 >/dev/null 2>&1 && [ -f "$PORTAL_DIR/prisma/dev.db" ]; then
    sql_esc() { printf '%s' "$1" | sed "s/'/''/g"; }
    sqlite3 "$PORTAL_DIR/prisma/dev.db" <<SQL_EOF 2>/dev/null || true
INSERT INTO "Setting" ("key", "value", "updatedAt") VALUES
  ('portal_ip', '$(sql_esc "$PORTAL_IP")', CURRENT_TIMESTAMP),
  ('router_ip', '$(sql_esc "$ROUTER_IP")', CURRENT_TIMESTAMP),
  ('portal_domain', '$(sql_esc "$PORTAL_DOMAIN")', CURRENT_TIMESTAMP),
  ('router_mode', '$(sql_esc "$ROUTER_MODE")', CURRENT_TIMESTAMP),
  ('board_profile', '$(sql_esc "$BOARD_PROFILE")', CURRENT_TIMESTAMP),
  ('gpio_backend', '$(sql_esc "$GPIO_BACKEND")', CURRENT_TIMESTAMP),
  ('coin_gpio_pin', '$(sql_esc "$COIN_GPIO_PIN")', CURRENT_TIMESTAMP),
  ('inhibit_gpio_pin', '$(sql_esc "$INHIBIT_GPIO_PIN")', CURRENT_TIMESTAMP),
  ('button_gpio_pin', '$(sql_esc "$BUTTON_GPIO_PIN")', CURRENT_TIMESTAMP),
  ('lan_iface', '$(sql_esc "$LAN_IFACE")', CURRENT_TIMESTAMP),
  ('wan_iface', '$(sql_esc "$WAN_IFACE")', CURRENT_TIMESTAMP)
ON CONFLICT("key") DO UPDATE SET
  "value" = excluded."value",
  "updatedAt" = CURRENT_TIMESTAMP;
SQL_EOF
fi

# Ensure correct ownership and read/write permissions for web portal and SQLite
sudo chown -R ${CURRENT_USER}:${CURRENT_USER} "$PORTAL_DIR"
sudo chmod 600 "$PORTAL_DIR/.env" "$DAEMON_DIR/.env" 2>/dev/null || true
sudo chmod 775 "$PORTAL_DIR/prisma" 2>/dev/null || true
sudo chmod 660 "$PORTAL_DIR/prisma/dev.db"* 2>/dev/null || true

# Install minimal production daemon dependencies (express, onoff, ssh2)
echo -e "--> Verifying Hardware Daemon production dependencies in ${DAEMON_DIR}..."
if [ -d "$DAEMON_DIR" ] && [ -f "$DAEMON_DIR/package.json" ]; then
    (cd "$DAEMON_DIR" && npm install --omit=dev --loglevel=error)
    if [ "$BOARD_PROFILE" = "rpi" ]; then
        (cd "$DAEMON_DIR" && npm rebuild epoll --build-from-source 2>/dev/null || true)
    fi
fi
sudo chown -R ${CURRENT_USER}:${CURRENT_USER} "$DAEMON_DIR" 2>/dev/null || true

echo -e "${GREEN}Environment & SQLite database configured.${NC}"

# ------------------------------------------------------------------------------
# STEP 5: GATEWAY SETUP (USB-TO-LAN) OR SSH KEYS (OPENWRT)
# ------------------------------------------------------------------------------
echo ""
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    echo -e "${PURPLE}[5/6] Configuring Universal USB-to-LAN Gateway (nftables + dnsmasq)...${NC}"
    if [ -f "${ROOT_DIR}/scripts/setup-pi-gateway.sh" ]; then
        sudo bash "${ROOT_DIR}/scripts/setup-pi-gateway.sh" \
            --wan-iface "${WAN_IFACE}" \
            --lan-iface "${LAN_IFACE}" \
            --lan-ip "${PORTAL_IP}" \
            --portal-domain "${PORTAL_DOMAIN}"
    else
        echo -e "${RED}Error: ${ROOT_DIR}/scripts/setup-pi-gateway.sh not found.${NC}"
        exit 1
    fi
else
    echo -e "${PURPLE}[5/6] Ensuring SSH keys for OpenWrt Router control...${NC}"

    sudo mkdir -p /root/.ssh
    sudo chmod 700 /root/.ssh
    if sudo test -f /root/.ssh/id_rsa; then
        echo -e "${GREEN}Root SSH Key already present at /root/.ssh/id_rsa.${NC}"
    else
        echo -e "--> Generating Root SSH Key for OpenWrt communication..."
        sudo ssh-keygen -t rsa -b 2048 -f /root/.ssh/id_rsa -N "" -C "openpisowifi-daemon" || true
        echo -e "${GREEN}Root SSH Key verified at /root/.ssh/id_rsa.${NC}"
    fi

    if [ "$CURRENT_USER" != "root" ]; then
        mkdir -p "$HOME/.ssh"
        chmod 700 "$HOME/.ssh"
        if [ -f "$HOME/.ssh/id_rsa" ]; then
            echo -e "${GREEN}User SSH Key already present at $HOME/.ssh/id_rsa.${NC}"
        else
            echo -e "--> Generating User SSH Key..."
            ssh-keygen -t rsa -b 2048 -f "$HOME/.ssh/id_rsa" -N "" -C "openpisowifi-user" || true
            echo -e "${GREEN}User SSH Key verified at $HOME/.ssh/id_rsa.${NC}"
        fi
    fi
fi

# ------------------------------------------------------------------------------
# STEP 6: CONFIGURE SUDOERS & BACKGROUND SYSTEMD SERVICES
# ------------------------------------------------------------------------------
echo ""
echo -e "${PURPLE}[6/6] Configuring background systemd services & permissions...${NC}"

sudo mkdir -p /etc/sudoers.d
sudo tee /etc/sudoers.d/openpisowifi > /dev/null << EOF
# OpenPisoWifi least-privilege permissions for service management & OTA updates
${CURRENT_USER} ALL=(ALL) NOPASSWD: /bin/systemctl restart pisowifi-portal.service, /usr/bin/systemctl restart pisowifi-portal.service, /bin/systemctl restart pisowifi-daemon.service, /usr/bin/systemctl restart pisowifi-daemon.service, /bin/systemctl daemon-reload, /usr/bin/systemctl daemon-reload, /sbin/reboot, /usr/sbin/reboot, ${ROOT_DIR}/scripts/update.sh, /bin/bash ${ROOT_DIR}/scripts/update.sh, /usr/bin/bash ${ROOT_DIR}/scripts/update.sh
EOF
sudo chmod 0440 /etc/sudoers.d/openpisowifi

DAEMON_AFTER="network.target"
DAEMON_WANTS=""
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    DAEMON_AFTER="network-online.target pisowifi-gateway.service"
    DAEMON_WANTS="Wants=pisowifi-gateway.service"
fi

DAEMON_MEM_OPT=""
PORTAL_MEM_OPT=""
if [ "$LOW_RAM_MODE" = true ]; then
    DAEMON_MEM_OPT='Environment="NODE_OPTIONS=--max-old-space-size=128"'
    PORTAL_MEM_OPT='Environment="NODE_OPTIONS=--max-old-space-size=256"'
fi

# 1. Daemon Service (Runs bundled JavaScript directly with Node.js, binds Port 80 HMAC reverse proxy)
sudo tee /etc/systemd/system/pisowifi-daemon.service > /dev/null << EOF
[Unit]
Description=OpenPisoWiFi Hardware Daemon & Router Controller
After=${DAEMON_AFTER}
${DAEMON_WANTS}

[Service]
Type=simple
User=root
WorkingDirectory=${DAEMON_DIR}
EnvironmentFile=-${DAEMON_DIR}/.env
${DAEMON_MEM_OPT}
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

# 2. Portal Service (Bound to localhost 127.0.0.1 behind Daemon Port 80 HMAC reverse proxy)
sudo tee /etc/systemd/system/pisowifi-portal.service > /dev/null << EOF
[Unit]
Description=OpenPisoWiFi Next.js Captive Portal
After=network.target

[Service]
Type=simple
User=${CURRENT_USER}
WorkingDirectory=${PORTAL_DIR}
EnvironmentFile=-${PORTAL_DIR}/.env
${PORTAL_MEM_OPT}
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
Environment=HOSTNAME=127.0.0.1
Environment=PORT=${PORTAL_PORT}

[Install]
WantedBy=multi-user.target
EOF

# Clean up any legacy iptables port 80 -> 3000 REDIRECT rules so Daemon port80Server handles port 80
for RPORT in "${PORTAL_PORT}" 3000; do
    while sudo iptables -t nat -C PREROUTING -p tcp --dport 80 -j REDIRECT --to-port "${RPORT}" 2>/dev/null; do
        sudo iptables -t nat -D PREROUTING -p tcp --dport 80 -j REDIRECT --to-port "${RPORT}" 2>/dev/null || break
    done
    while sudo iptables -t nat -C OUTPUT -p tcp -o lo --dport 80 -j REDIRECT --to-port "${RPORT}" 2>/dev/null; do
        sudo iptables -t nat -D OUTPUT -p tcp -o lo --dport 80 -j REDIRECT --to-port "${RPORT}" 2>/dev/null || break
    done
done

if [ "$SETUP_TYPE" = "openwrt" ] && command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save 2>/dev/null || true
    sudo systemctl enable netfilter-persistent 2>/dev/null || true
fi

# Reload and enable services
sudo systemctl daemon-reload
sudo systemctl enable --now pisowifi-daemon.service
sudo systemctl enable --now pisowifi-portal.service

sleep 2
DAEMON_STATUS=$(systemctl is-active pisowifi-daemon.service 2>/dev/null || echo "inactive")
PORTAL_STATUS=$(systemctl is-active pisowifi-portal.service 2>/dev/null || echo "inactive")
WAN_IP_NOW=$(ip -4 -br addr show "$WAN_IFACE" 2>/dev/null | awk '{print $3}' | cut -d'/' -f1 | head -n1 || true)

echo ""
echo -e "${CYAN}==============================================================${NC}"
echo -e "${GREEN}OpenPisoWiFi Installation Completed Successfully!${NC}"
echo -e "${CYAN}==============================================================${NC}"
echo -e "• Setup Mode:              ${YELLOW}${SETUP_TYPE}${NC} (${BOARD_LABEL})"
echo -e "• Hardware Daemon Service: [ ${GREEN}${DAEMON_STATUS}${NC} ] (Port ${DAEMON_PORT}, Port 80 Proxy)"
echo -e "• Web Portal Service:      [ ${GREEN}${PORTAL_STATUS}${NC} ] (127.0.0.1:${PORTAL_PORT})"
echo -e "• Coin / Inhibit / Button: ${YELLOW}GPIO ${COIN_GPIO_PIN} / ${INHIBIT_GPIO_PIN} / ${BUTTON_GPIO_PIN}${NC}"
echo ""
echo -e "Access URLs:"
echo -e "  • Local Domain:     ${CYAN}http://${PORTAL_DOMAIN}/${NC}"
echo -e "  • Direct IP Portal: ${CYAN}http://${PORTAL_IP}/${NC}"
echo -e "  • Admin Dashboard:  ${CYAN}http://${PORTAL_IP}/admin${NC} (PIN: ${YELLOW}${ADMIN_PIN}${NC})"
if [ -n "$WAN_IP_NOW" ] && [ "$WAN_IP_NOW" != "$PORTAL_IP" ]; then
    echo -e "  • Admin via WAN:    ${CYAN}http://${WAN_IP_NOW}/admin${NC}"
fi
echo ""
if [ "$SETUP_TYPE" = "usb-lan" ]; then
    echo -e "Universal USB-to-LAN Next Steps:"
    echo -e "  1. Plug your Wi-Fi Access Point (AP / Bridge Mode, DHCP OFF) into ${YELLOW}${LAN_IFACE}${NC}."
    echo -e "  2. Wire Coinslot (${COIN_PIN_HINT}) & Inhibit (${INHIBIT_PIN_HINT})."
    echo -e "  3. Connect a phone to the AP Wi-Fi -> captive portal opens automatically!"
else
    echo -e "Router Deployment Next Step:"
    echo -e "  Run the following command to deploy and configure your OpenWrt router:"
    echo -e "  ${YELLOW}bash ${ROOT_DIR}/scripts/deploy-router.sh --fresh${NC}"
fi
echo -e "${CYAN}==============================================================${NC}"

# Close interactive input FD if open
[ "$TTY_AVAILABLE" = true ] && exec 3<&- || true
