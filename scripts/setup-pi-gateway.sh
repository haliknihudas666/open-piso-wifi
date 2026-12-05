#!/bin/bash
# ==============================================================================
# OpenPisoWiFi - Universal Linux SBC Gateway Setup (USB-to-LAN Mode)
# ==============================================================================
# Turns an Orange Pi, Raspberry Pi, or any Linux SBC into a universal router &
# captive portal gateway without needing an OpenWrt router.
# - WAN interface = Connected to ISP modem/ONT via DHCP (e.g., eth0 / end0)
# - LAN interface = USB-to-LAN 10.0.0.1/22 connected to ANY Wi-Fi AP (Bridge/AP mode)
# - nftables: Kernel-level hardware-speed NAT, authorization sets, and captive redirect
# - dnsmasq: DHCP server (10.0.0.10 - 10.0.3.250) + local domain DNS + ARP pinning hook
# - systemd: pisowifi-gateway.service restores LAN IP, nftables, MAC rules & QoS on boot
#
# Usage:
#   sudo ./scripts/setup-pi-gateway.sh --wan-iface eth0 --lan-iface enx...
#   sudo ./scripts/setup-pi-gateway.sh --dry-run
#   sudo ./scripts/setup-pi-gateway.sh --rollback
#   sudo ./scripts/setup-pi-gateway.sh --status
# ==============================================================================

set -eo pipefail

# ANSI Color Codes
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

# Default Configuration Parameters
WAN_IFACE="${WAN_IFACE:-}"
LAN_IFACE="${LAN_IFACE:-}"
LAN_IP="${LAN_IP:-10.0.0.1}"
LAN_PREFIX="${LAN_PREFIX:-22}"
LAN_NETMASK="${LAN_NETMASK:-255.255.252.0}"
DHCP_RANGE="${DHCP_RANGE:-}"
PORTAL_DOMAIN="${PORTAL_DOMAIN:-wifi.local}"
PORTAL_PORT="${PORTAL_PORT:-3000}"

DRY_RUN=false
ROLLBACK=false
STATUS_CHECK=false

# Parse command line flags
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    --rollback)
      ROLLBACK=true
      shift
      ;;
    --status)
      STATUS_CHECK=true
      shift
      ;;
    --wan-iface)
      WAN_IFACE="$2"
      shift 2
      ;;
    --wan-iface=*)
      WAN_IFACE="${1#*=}"
      shift
      ;;
    --lan-iface)
      LAN_IFACE="$2"
      shift 2
      ;;
    --lan-iface=*)
      LAN_IFACE="${1#*=}"
      shift
      ;;
    --lan-ip)
      LAN_IP="$2"
      shift 2
      ;;
    --lan-ip=*)
      LAN_IP="${1#*=}"
      shift
      ;;
    --lan-prefix)
      LAN_PREFIX="$2"
      shift 2
      ;;
    --lan-prefix=*)
      LAN_PREFIX="${1#*=}"
      shift
      ;;
    --portal-domain)
      PORTAL_DOMAIN="$2"
      shift 2
      ;;
    --portal-domain=*)
      PORTAL_DOMAIN="${1#*=}"
      shift
      ;;
    --dhcp-range)
      DHCP_RANGE="$2"
      shift 2
      ;;
    --dhcp-range=*)
      DHCP_RANGE="${1#*=}"
      shift
      ;;
    *)
      echo -e "${RED}Unknown option: $1${NC}"
      exit 1
      ;;
  esac
done

# Auto-detect WAN and USB-to-LAN interfaces if omitted
detect_interfaces() {
  if [ -z "$WAN_IFACE" ]; then
    WAN_IFACE=$(ip -4 route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev") {print $(i+1); exit}}' || true)
  fi
  if [ -z "$WAN_IFACE" ] && [ -f /etc/openpiso/gateway.conf ]; then
    WAN_IFACE=$(grep -E '^WAN_IFACE=' /etc/openpiso/gateway.conf 2>/dev/null | head -n1 | cut -d'=' -f2- || true)
  fi
  [ -z "$WAN_IFACE" ] && WAN_IFACE="eth0"

  if [ -z "$LAN_IFACE" ] && [ -f /etc/openpiso/gateway.conf ]; then
    LAN_IFACE=$(grep -E '^LAN_IFACE=' /etc/openpiso/gateway.conf 2>/dev/null | head -n1 | cut -d'=' -f2- || true)
  fi

  if [ -z "$LAN_IFACE" ]; then
    local usb_candidate=""
    local other_candidate=""
    for devpath in /sys/class/net/*; do
      [ -e "$devpath" ] || continue
      local ifname
      ifname=$(basename "$devpath")
      case "$ifname" in
        lo|"$WAN_IFACE"|wl*|wlan*|docker*|br-*|veth*|virbr*|tun*|tap*) continue ;;
      esac
      [ -d "$devpath/wireless" ] && continue
      local real_dev
      real_dev=$(readlink -f "$devpath/device" 2>/dev/null || true)
      if echo "$real_dev" | grep -qi "usb"; then
        usb_candidate="$ifname"
        break
      elif [ -z "$other_candidate" ]; then
        other_candidate="$ifname"
      fi
    done
    LAN_IFACE="${usb_candidate:-${other_candidate:-eth1}}"
  fi
}

detect_interfaces

if [ -z "$DHCP_RANGE" ]; then
  if [ "$LAN_IP" = "10.0.0.1" ] && [ "$LAN_PREFIX" = "22" ]; then
    DHCP_RANGE="10.0.0.10,10.0.3.250,255.255.252.0,12h"
  else
    LAN_BASE=$(echo "$LAN_IP" | cut -d'.' -f1-3)
    DHCP_RANGE="${LAN_BASE}.10,${LAN_BASE}.240,255.255.255.0,12h"
  fi
fi

# ------------------------------------------------------------------------------
# STATUS CHECK
# ------------------------------------------------------------------------------
if [ "$STATUS_CHECK" = true ]; then
  echo -e "${CYAN}==============================================================${NC}"
  echo -e "${GREEN}OpenPisoWiFi - Universal USB-to-LAN Gateway Status${NC}"
  echo -e "${CYAN}==============================================================${NC}"
  echo -e "• WAN Interface ($WAN_IFACE): $(ip -br addr show "$WAN_IFACE" 2>/dev/null || echo "NOT FOUND")"
  echo -e "• LAN Interface ($LAN_IFACE): $(ip -br addr show "$LAN_IFACE" 2>/dev/null || echo "NOT FOUND")"
  echo -e "• IP Forwarding: $(sysctl -n net.ipv4.ip_forward 2>/dev/null || echo "0")"
  echo -e "• pisowifi-gateway Service: $(systemctl is-active pisowifi-gateway.service 2>/dev/null || echo "inactive")"
  echo -e "• dnsmasq Service: $(systemctl is-active dnsmasq 2>/dev/null || echo "inactive")"
  if command -v nft >/dev/null 2>&1; then
    if nft list table inet piso_portal >/dev/null 2>&1; then
      echo -e "• nftables piso_portal: active"
      AUTH_COUNT=$(nft list set inet piso_portal piso_auth 2>/dev/null | grep -oE '([0-9a-f]{2}:){5}[0-9a-f]{2}' | wc -l || echo "0")
      WL_COUNT=$(nft list set inet piso_portal piso_whitelist 2>/dev/null | grep -oE '([0-9a-f]{2}:){5}[0-9a-f]{2}' | wc -l || echo "0")
      BL_COUNT=$(nft list set inet piso_portal piso_blacklist 2>/dev/null | grep -oE '([0-9a-f]{2}:){5}[0-9a-f]{2}' | wc -l || echo "0")
      echo -e "• Authorized Clients: ${AUTH_COUNT} | VIP Whitelist: ${WL_COUNT} | Blacklist: ${BL_COUNT}"
    else
      echo -e "• nftables piso_portal: NOT LOADED"
    fi
  fi
  if [ -f /var/lib/misc/dnsmasq.leases ]; then
    echo -e "• Active DHCP Leases: $(wc -l < /var/lib/misc/dnsmasq.leases 2>/dev/null || echo "0")"
  fi
  exit 0
fi

# ------------------------------------------------------------------------------
# ROOT PERMISSION CHECK
# ------------------------------------------------------------------------------
if [ "$EUID" -ne 0 ] && [ "$DRY_RUN" = false ]; then
  echo -e "${RED}Please run as root (sudo ./scripts/setup-pi-gateway.sh)${NC}"
  exit 1
fi

# ------------------------------------------------------------------------------
# ROLLBACK HANDLER
# ------------------------------------------------------------------------------
if [ "$ROLLBACK" = true ]; then
  echo -e "${YELLOW}==============================================================${NC}"
  echo -e "${YELLOW}Rolling back OpenPisoWiFi Gateway configuration...${NC}"
  echo -e "${YELLOW}==============================================================${NC}"

  systemctl disable --now pisowifi-gateway.service 2>/dev/null || true
  rm -f /etc/systemd/system/pisowifi-gateway.service
  rm -f /usr/local/sbin/openpiso-gateway-apply.sh
  systemctl daemon-reload 2>/dev/null || true

  rm -f /etc/dnsmasq.d/openpiso-gateway.conf
  rm -f /etc/pisowifi-dhcp-hook.sh
  systemctl restart dnsmasq 2>/dev/null || true

  if command -v nft >/dev/null 2>&1; then
    nft delete table inet piso_portal 2>/dev/null || true
    nft delete table inet piso 2>/dev/null || true
    nft delete table inet piso_shield 2>/dev/null || true
  fi
  rm -f /etc/nftables.d/openpiso-gateway.nft
  if [ -f /etc/nftables.conf ]; then
    sed -i '\|/etc/nftables.d/openpiso-gateway.nft|d' /etc/nftables.conf 2>/dev/null || true
  fi

  rm -f /etc/sysctl.d/99-openpiso-gateway.conf
  sysctl -w net.ipv4.ip_forward=0 2>/dev/null || true

  if command -v nmcli >/dev/null 2>&1 && systemctl is-active --quiet NetworkManager 2>/dev/null; then
    nmcli connection delete "openpiso-lan" 2>/dev/null || true
  fi
  rm -f /etc/systemd/network/20-openpiso-lan.network
  rm -f /etc/network/interfaces.d/openpiso-lan
  rm -rf /etc/openpiso

  echo -e "${GREEN}Rollback completed. Gateway settings removed.${NC}"
  exit 0
fi

echo -e "${CYAN}==============================================================${NC}"
echo -e "${GREEN}Configuring Universal USB-to-LAN Gateway${NC}"
echo -e "${CYAN}==============================================================${NC}"
echo -e "• WAN Interface (ISP)  : ${YELLOW}${WAN_IFACE}${NC}"
echo -e "• LAN Interface (AP)   : ${YELLOW}${LAN_IFACE}${NC}"
echo -e "• Gateway Subnet       : ${YELLOW}${LAN_IP}/${LAN_PREFIX}${NC}"
echo -e "• DHCP Pool Range      : ${YELLOW}${DHCP_RANGE}${NC}"
echo -e "• Local Portal Domain  : ${YELLOW}${PORTAL_DOMAIN}${NC}"
echo -e "• Captive Portal Port  : ${YELLOW}:${PORTAL_PORT}${NC}"
echo -e "• Dry Run Mode         : ${YELLOW}${DRY_RUN}${NC}"
echo ""

if [ "$WAN_IFACE" = "$LAN_IFACE" ]; then
  echo -e "${RED}Error: WAN interface and LAN interface cannot be the same (${WAN_IFACE}).${NC}"
  exit 1
fi

# ------------------------------------------------------------------------------
# 1. DEPENDENCY CHECKS & INSTALLATION
# ------------------------------------------------------------------------------
REQUIRED_PACKAGES=(dnsmasq nftables conntrack ethtool iproute2)
MISSING_PACKAGES=()

for pkg in "${REQUIRED_PACKAGES[@]}"; do
  if ! dpkg -s "$pkg" >/dev/null 2>&1; then
    MISSING_PACKAGES+=("$pkg")
  fi
done

if [ ${#MISSING_PACKAGES[@]} -gt 0 ]; then
  echo -e "${YELLOW}Installing required gateway packages: ${MISSING_PACKAGES[*]}...${NC}"
  if [ "$DRY_RUN" = false ]; then
    apt-get update -y
    DEBIAN_FRONTEND=noninteractive apt-get install -y "${MISSING_PACKAGES[@]}"
  fi
fi

# ------------------------------------------------------------------------------
# 2. SYSCTL KERNEL CONFIGURATION (IP FORWARDING, IPV6 DISABLE ON LAN, RPS)
# ------------------------------------------------------------------------------
echo -e "${CYAN}Configuring Linux Kernel IP Routing, Sysctl & IPv6 isolation...${NC}"
SYSCTL_CONF="/etc/sysctl.d/99-openpiso-gateway.conf"

if [ "$DRY_RUN" = false ]; then
  cat <<EOF > "$SYSCTL_CONF"
# OpenPisoWiFi Universal Gateway Kernel Routing
net.ipv4.ip_forward = 1
net.ipv4.conf.all.route_localnet = 1
net.ipv4.conf.default.rp_filter = 2
net.ipv4.conf.all.rp_filter = 2
net.ipv6.conf.${LAN_IFACE}.disable_ipv6 = 1
net.core.netdev_max_backlog = 8192
net.netfilter.nf_conntrack_tcp_timeout_established = 7440
net.netfilter.nf_conntrack_tcp_timeout_close_wait = 60
net.netfilter.nf_conntrack_tcp_timeout_fin_wait = 120
EOF
  sysctl -p "$SYSCTL_CONF" >/dev/null 2>&1 || sysctl --system >/dev/null 2>&1 || true
fi
echo -e "${GREEN}IP Forwarding & LAN IPv6 isolation enabled.${NC}"

# ------------------------------------------------------------------------------
# 3. LAN INTERFACE STATIC IP CONFIGURATION (PERSISTENT ACROSS ALL STACKS)
# ------------------------------------------------------------------------------
echo -e "${CYAN}Configuring persistent LAN Interface (${LAN_IFACE} -> ${LAN_IP}/${LAN_PREFIX})...${NC}"

if [ "$DRY_RUN" = false ]; then
  if command -v nmcli >/dev/null 2>&1 && systemctl is-active --quiet NetworkManager 2>/dev/null; then
    nmcli connection delete "openpiso-lan" 2>/dev/null || true
    nmcli connection add type ethernet con-name "openpiso-lan" ifname "$LAN_IFACE" \
      ipv4.method manual ipv4.addresses "${LAN_IP}/${LAN_PREFIX}" \
      ipv4.never-default yes ipv6.method disabled \
      connection.autoconnect yes >/dev/null 2>&1 || true
    nmcli connection up "openpiso-lan" >/dev/null 2>&1 || true
  fi

  if [ -d /etc/systemd/network ] && systemctl is-enabled --quiet systemd-networkd 2>/dev/null; then
    cat <<EOF > /etc/systemd/network/20-openpiso-lan.network
[Match]
Name=${LAN_IFACE}

[Network]
Address=${LAN_IP}/${LAN_PREFIX}
IPv6AcceptRA=no
LinkLocalAddressing=no
ConfigureWithoutCarrier=yes
EOF
    systemctl restart systemd-networkd 2>/dev/null || true
  fi

  if [ -d /etc/network/interfaces.d ]; then
    cat <<EOF > /etc/network/interfaces.d/openpiso-lan
allow-hotplug ${LAN_IFACE}
iface ${LAN_IFACE} inet static
    address ${LAN_IP}/${LAN_PREFIX}
EOF
  fi

  # Immediate activation even if AP is not plugged in yet
  ip link set "$LAN_IFACE" up 2>/dev/null || true
  ip addr replace "${LAN_IP}/${LAN_PREFIX}" dev "$LAN_IFACE" 2>/dev/null || true
fi
echo -e "${GREEN}LAN interface configured (${LAN_IP}/${LAN_PREFIX}).${NC}"

# ------------------------------------------------------------------------------
# 4. DNSMASQ DHCP, ARP PINNING HOOK & PORTAL DOMAIN RESOLUTION
# ------------------------------------------------------------------------------
echo -e "${CYAN}Configuring dnsmasq (DHCP, ARP Hook & ${PORTAL_DOMAIN} -> ${LAN_IP})...${NC}"
DNSMASQ_CONF="/etc/dnsmasq.d/openpiso-gateway.conf"

if [ "$DRY_RUN" = false ]; then
  mkdir -p /etc/dnsmasq.d /var/lib/misc

  cat <<'EOF' > /etc/pisowifi-dhcp-hook.sh
#!/bin/sh
# Real-time DHCP Event Hook for OpenPisoWiFi Universal Gateway
# Pins kernel ARP entries as 'nud permanent' on IP assign/renew to reduce
# packet drops during MAC randomization or AP roaming.
ACTION="$1"
MAC="$2"
IP="$3"
IFACE="${DNSMASQ_INTERFACE:-}"
if [ -z "$IFACE" ] && [ -f /etc/openpiso/gateway.conf ]; then
  IFACE=$(grep -E '^LAN_IFACE=' /etc/openpiso/gateway.conf 2>/dev/null | head -n1 | cut -d'=' -f2-)
fi
[ -z "$IFACE" ] && IFACE="eth1"

case "$ACTION" in
  add|old)
    if [ -n "$IP" ] && [ -n "$MAC" ]; then
      ip neigh replace "$IP" lladdr "$MAC" dev "$IFACE" nud permanent 2>/dev/null || true
    fi
    ;;
  del)
    if [ -n "$IP" ]; then
      ip neigh delete "$IP" dev "$IFACE" 2>/dev/null || true
    fi
    ;;
esac
EOF
  chmod +x /etc/pisowifi-dhcp-hook.sh

  # NOTE: NEVER hijack captive probe domains (connectivitycheck.gstatic.com, captive.apple.com, etc.)
  # in dnsmasq! Unauthenticated HTTP probes are intercepted by nftables port 80 redirect; once
  # authorized (@piso_auth), probes must resolve real IPs so phones immediately recognize Internet!
  cat <<EOF > "$DNSMASQ_CONF"
# ==============================================================================
# OpenPisoWiFi Universal Gateway DHCP & Local DNS
# ==============================================================================
interface=${LAN_IFACE}
except-interface=lo
listen-address=${LAN_IP}
bind-dynamic
domain-needed
bogus-priv
filter-AAAA
dhcp-authoritative
dhcp-lease-max=4096
dhcp-leasefile=/var/lib/misc/dnsmasq.leases
dhcp-script=/etc/pisowifi-dhcp-hook.sh
dhcp-scriptuser=root

# DHCP IP Pool
dhcp-range=${DHCP_RANGE}
dhcp-option=option:router,${LAN_IP}
dhcp-option=option:dns-server,${LAN_IP}

# Local Portal Domain Shortcuts (without poisoning OS captive probe domains)
address=/${PORTAL_DOMAIN}/${LAN_IP}
address=/piso.wifi/${LAN_IP}

# Upstream Public DNS
server=1.1.1.1
server=8.8.8.8
EOF

  # Ensure /etc/hosts also maps portal domain
  ESCAPED_DOM=$(printf '%s' "$PORTAL_DOMAIN" | sed 's/\./\\./g')
  sed -i -E "/[[:space:]]${ESCAPED_DOM}([[:space:]]|$)/d" /etc/hosts 2>/dev/null || true
  echo "${LAN_IP} ${PORTAL_DOMAIN}" >> /etc/hosts

  dnsmasq --test >/dev/null 2>&1 || {
    echo -e "${RED}Error: dnsmasq configuration test failed:${NC}"
    dnsmasq --test || true
    exit 1
  }

  systemctl enable dnsmasq >/dev/null 2>&1 || true
  systemctl restart dnsmasq
fi
echo -e "${GREEN}dnsmasq active on ${LAN_IFACE} (${LAN_IP}).${NC}"

# ------------------------------------------------------------------------------
# 5. NFTABLES FIREWALL, CAPTIVE REDIRECT & BOOT PERSISTENCE
# ------------------------------------------------------------------------------
echo -e "${CYAN}Applying hardened nftables NAT & Authorization Sets...${NC}"
NFT_FILE="/etc/nftables.d/openpiso-gateway.nft"

if [ "$DRY_RUN" = false ]; then
  mkdir -p /etc/nftables.d /etc/openpiso /usr/local/sbin
  touch /etc/openpiso/whitelist.list /etc/openpiso/blacklist.list

  cat <<EOF > /etc/openpiso/gateway.conf
WAN_IFACE=${WAN_IFACE}
LAN_IFACE=${LAN_IFACE}
LAN_IP=${LAN_IP}
LAN_PREFIX=${LAN_PREFIX}
PORTAL_DOMAIN=${PORTAL_DOMAIN}
EOF

  cat <<EOF > "$NFT_FILE"
#!/usr/sbin/nft -f
# ==============================================================================
# OpenPisoWiFi inet piso_portal firewall table (Universal USB-to-LAN Gateway)
# ==============================================================================

table inet piso_portal
delete table inet piso_portal

table inet piso_portal {
  # Authorized Client MAC Addresses with dynamic kernel timeouts
  set piso_auth {
    type ether_addr
    flags timeout
  }

  # Whitelisted Devices (Always allowed, e.g. Owner phone or admin devices)
  set piso_whitelist {
    type ether_addr
  }

  # Blacklisted Devices (Permanently blocked)
  set piso_blacklist {
    type ether_addr
  }

  # Inbound packet filtering (Services hosted on this SBC)
  chain input {
    type filter hook input priority filter; policy drop;

    # Allow established and related traffic
    ct state established,related accept

    # Allow localhost traffic
    iif "lo" accept

    # Drop blacklisted clients immediately
    ether saddr @piso_blacklist drop

    # Rate-limited ICMP echo (ping)
    icmp type echo-request limit rate 10/second burst 20 packets accept

    # Allow DHCP and rate-limited DNS from LAN
    iif "${LAN_IFACE}" udp dport 67-68 accept
    iif "${LAN_IFACE}" udp dport 53 limit rate 20/second burst 40 packets accept
    iif "${LAN_IFACE}" tcp dport 53 limit rate 20/second burst 40 packets accept

    # Fast-reject HTTPS/QUIC to portal IP so HTTPS-First browsers fall back to HTTP
    iif "${LAN_IFACE}" ip daddr ${LAN_IP} tcp dport 443 reject with tcp reset
    iif "${LAN_IFACE}" ip daddr ${LAN_IP} udp dport 443 reject

    # Allow HTTP (80, daemon proxy) and satellite API (4000, daemon-authenticated); never expose :3000
    iif "${LAN_IFACE}" tcp dport { 80, 4000 } accept

    # Allow WAN HTTP (:80) and SSH (:22) for admin management from upstream LAN
    iif "${WAN_IFACE}" tcp dport { 22, 80 } accept

    # Allow SSH on LAN for VIP whitelist & local management
    iif "${LAN_IFACE}" tcp dport 22 accept
  }

  # Forwarded traffic filtering (Client internet access)
  chain forward {
    type filter hook forward priority filter; policy drop;

    # Drop blacklisted devices FIRST (before ct state established,related!)
    ether saddr @piso_blacklist drop

    # Allow WAN return traffic only (LAN outbound must re-match @piso_whitelist or @piso_auth)
    iif "${WAN_IFACE}" ct state established,related accept

    # Allow whitelisted devices without payment
    ether saddr @piso_whitelist accept

    # Allow paid authorized customers from LAN -> WAN
    iif "${LAN_IFACE}" oif "${WAN_IFACE}" ether saddr @piso_auth accept

    # Fast TCP RST / UDP reject for unauthorized connections so captive detection triggers immediately
    meta l4proto tcp reject with tcp reset
    meta l4proto udp reject
  }

  # Network Address Translation (NAT) & Captive Redirection
  chain prerouting {
    type nat hook prerouting priority dstnat; policy accept;

    # Skip redirection for authorized or whitelisted users
    ether saddr @piso_whitelist return
    ether saddr @piso_auth return

    # Force unauthorized DNS queries to local dnsmasq (prevents DNS tunneling)
    iif "${LAN_IFACE}" ip daddr != ${LAN_IP} udp dport 53 redirect to :53
    iif "${LAN_IFACE}" ip daddr != ${LAN_IP} tcp dport 53 redirect to :53

    # Intercept HTTP Port 80 from unauthorized clients -> local port 80 daemon reverse proxy
    iif "${LAN_IFACE}" tcp dport 80 redirect to :80
  }

  # Masquerade outbound traffic to ISP WAN
  chain postrouting {
    type nat hook postrouting priority srcnat; policy accept;
    oif "${WAN_IFACE}" masquerade
  }
}
EOF

  # Ensure /etc/nftables.conf includes our file (if nftables.service runs at boot, it won't wipe piso_portal)
  if [ -f /etc/nftables.conf ] && ! grep -q '/etc/nftables.d/openpiso-gateway.nft' /etc/nftables.conf 2>/dev/null; then
    echo 'include "/etc/nftables.d/openpiso-gateway.nft"' >> /etc/nftables.conf
  fi

  # Helper script executed on boot and apply to restore IP, nftables, MAC lists & QoS
  cat <<'EOF' > /usr/local/sbin/openpiso-gateway-apply.sh
#!/bin/bash
set -e
[ -f /etc/openpiso/gateway.conf ] && . /etc/openpiso/gateway.conf

LAN_IF="${LAN_IFACE:-eth1}"
LAN_IP_VAL="${LAN_IP:-10.0.0.1}"
LAN_PRE_VAL="${LAN_PREFIX:-22}"

if ip link show "$LAN_IF" >/dev/null 2>&1; then
  ip link set "$LAN_IF" up || true
  ip addr replace "${LAN_IP_VAL}/${LAN_PRE_VAL}" dev "$LAN_IF" 2>/dev/null || true
fi

if [ -f /etc/sysctl.d/99-openpiso-gateway.conf ]; then
  sysctl -p /etc/sysctl.d/99-openpiso-gateway.conf >/dev/null 2>&1 || true
fi

if [ -f /etc/nftables.d/openpiso-gateway.nft ]; then
  nft -f /etc/nftables.d/openpiso-gateway.nft
fi

if [ -f /etc/openpiso/whitelist.list ]; then
  while IFS= read -r mac; do
    mac=$(printf '%s' "$mac" | tr -d '\r\n ')
    [ -n "$mac" ] && nft add element inet piso_portal piso_whitelist "{ $mac }" 2>/dev/null || true
  done < /etc/openpiso/whitelist.list
fi

if [ -f /etc/openpiso/blacklist.list ]; then
  while IFS= read -r mac; do
    mac=$(printf '%s' "$mac" | tr -d '\r\n ')
    [ -n "$mac" ] && nft add element inet piso_portal piso_blacklist "{ $mac }" 2>/dev/null || true
  done < /etc/openpiso/blacklist.list
fi

if [ -f /etc/openpiso/qos.conf ]; then
  . /etc/openpiso/qos.conf
  Q_LAN="${LAN_IF:-$LAN_IFACE}"
  Q_WAN="${WAN_IF:-$WAN_IFACE}"
  if [ -n "$DOWN" ] && [ "$DOWN" -gt 0 ] 2>/dev/null && [ -n "$Q_LAN" ]; then
    tc qdisc del dev "$Q_LAN" root 2>/dev/null || true
    tc qdisc add dev "$Q_LAN" root cake bandwidth "${DOWN}mbit" besteffort dual-dsthost nat 2>/dev/null || \
    tc qdisc add dev "$Q_LAN" root cake bandwidth "${DOWN}mbit" 2>/dev/null || \
    tc qdisc add dev "$Q_LAN" root handle 1: tbf rate "${DOWN}mbit" burst 64kb latency 50ms 2>/dev/null || true
  fi
  if [ -n "$UP" ] && [ "$UP" -gt 0 ] 2>/dev/null && [ -n "$Q_WAN" ]; then
    tc qdisc del dev "$Q_WAN" root 2>/dev/null || true
    tc qdisc add dev "$Q_WAN" root cake bandwidth "${UP}mbit" besteffort dual-srchost nat 2>/dev/null || \
    tc qdisc add dev "$Q_WAN" root cake bandwidth "${UP}mbit" 2>/dev/null || \
    tc qdisc add dev "$Q_WAN" root handle 1: tbf rate "${UP}mbit" burst 64kb latency 50ms 2>/dev/null || true
  fi
fi
EOF
  chmod +x /usr/local/sbin/openpiso-gateway-apply.sh

  cat <<'EOF' > /etc/systemd/system/pisowifi-gateway.service
[Unit]
Description=OpenPisoWiFi Universal USB-to-LAN Gateway Firewall & Interface Setup
After=network-online.target nftables.service
Wants=network-online.target
Before=pisowifi-daemon.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/openpiso-gateway-apply.sh

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable pisowifi-gateway.service >/dev/null 2>&1 || true
  systemctl restart pisowifi-gateway.service
fi
echo -e "${GREEN}nftables & pisowifi-gateway.service active (piso_auth, piso_whitelist, piso_blacklist).${NC}"

# ------------------------------------------------------------------------------
# 6. SUMMARY & NEXT STEPS
# ------------------------------------------------------------------------------
echo ""
echo -e "${CYAN}==============================================================${NC}"
echo -e "${GREEN}OpenPisoWiFi Universal USB-to-LAN Gateway Setup Complete!${NC}"
echo -e "${CYAN}==============================================================${NC}"
echo -e "• WAN Interface : ${YELLOW}${WAN_IFACE}${NC} (DHCP client to ISP modem)"
echo -e "• LAN Interface : ${YELLOW}${LAN_IFACE}${NC} (Static ${LAN_IP}/${LAN_PREFIX})"
echo -e "• Next Steps:"
echo -e "  1. Plug Ethernet from LAN (${LAN_IFACE}) into your Wi-Fi Access Point (AP / Bridge Mode, DHCP OFF)."
echo -e "  2. Customers connect to your AP Wi-Fi -> SBC handles DHCP, DNS, Captive Portal & Bandwidth."
echo -e "  3. Restart services if needed: systemctl restart pisowifi-daemon pisowifi-portal"
echo -e "${CYAN}==============================================================${NC}"
