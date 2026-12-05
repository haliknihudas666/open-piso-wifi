import fs from 'node:fs';

export type BoardProfileId =
  | 'rpi'
  | 'orangepi_one'
  | 'orangepi_zero3'
  | 'generic_sbc'
  | 'x86_serial';

export interface BoardDefaults {
  profile: BoardProfileId;
  label: string;
  gpioBackend: 'auto' | 'gpiozero' | 'gpiod' | 'serial';
  coinGpio: number;
  inhibitGpio: number;
  buttonGpio: number;
}

export interface BoardPinResolution {
  bcm: number;
  physical: number;
  portName?: string;
}

export interface DetectedBoardInfo {
  model: string;
  profile: BoardProfileId;
  arch: string;
}

// Raspberry Pi 40-pin BCM -> Physical Pin
const RPI_BCM_TO_PHYSICAL: Record<number, number> = {
  0: 27, 1: 28, 2: 3, 3: 5, 4: 7, 5: 29, 6: 31, 7: 26,
  8: 24, 9: 21, 10: 19, 11: 23, 12: 32, 13: 33, 14: 8, 15: 10,
  16: 36, 17: 11, 18: 12, 19: 35, 20: 38, 21: 40, 22: 15, 23: 16,
  24: 18, 25: 22, 26: 37, 27: 13,
};

// Orange Pi One / PC / Lite / Plus (Allwinner H3) 40-pin GPIO line -> Physical & Port
// Formula: (PortLetter - 'A') * 32 + PinNum (PA=0.., PC=64.., PD=96.., PG=192..)
const ORANGEPI_ONE_PINS: Record<number, { physical: number; portName: string }> = {
  12:  { physical: 3,  portName: 'PA12' },
  11:  { physical: 5,  portName: 'PA11' },
  6:   { physical: 7,  portName: 'PA6' },
  13:  { physical: 8,  portName: 'PA13' },
  14:  { physical: 10, portName: 'PA14' },
  1:   { physical: 11, portName: 'PA1' },
  110: { physical: 12, portName: 'PD14' },
  0:   { physical: 13, portName: 'PA0' },
  3:   { physical: 15, portName: 'PA3' },
  68:  { physical: 16, portName: 'PC4' },
  71:  { physical: 18, portName: 'PC7' },
  64:  { physical: 19, portName: 'PC0' },
  65:  { physical: 21, portName: 'PC1' },
  2:   { physical: 22, portName: 'PA2' },
  66:  { physical: 23, portName: 'PC2' },
  67:  { physical: 24, portName: 'PC3' },
  21:  { physical: 26, portName: 'PA21' },
  19:  { physical: 27, portName: 'PA19' },
  18:  { physical: 28, portName: 'PA18' },
  7:   { physical: 29, portName: 'PA7' },
  8:   { physical: 31, portName: 'PA8' },
  200: { physical: 32, portName: 'PG8' },
  9:   { physical: 33, portName: 'PA9' },
  10:  { physical: 35, portName: 'PA10' },
  201: { physical: 36, portName: 'PG9' },
  20:  { physical: 37, portName: 'PA20' },
  198: { physical: 38, portName: 'PG6' },
  199: { physical: 40, portName: 'PG7' },
};

// Orange Pi Zero 3 / Zero 2 / Zero 2W (Allwinner H618/H616) 26-pin GPIO line -> Physical & Port
// PC=64.., PH=224..
const ORANGEPI_ZERO3_PINS: Record<number, { physical: number; portName: string }> = {
  229: { physical: 3,  portName: 'PH5' },
  228: { physical: 5,  portName: 'PH4' },
  73:  { physical: 7,  portName: 'PC9' },
  226: { physical: 8,  portName: 'PH2' },
  227: { physical: 10, portName: 'PH3' },
  70:  { physical: 11, portName: 'PC6' },
  75:  { physical: 12, portName: 'PC11' },
  69:  { physical: 13, portName: 'PC5' },
  72:  { physical: 15, portName: 'PC8' },
  79:  { physical: 16, portName: 'PC15' },
  78:  { physical: 18, portName: 'PC14' },
  231: { physical: 19, portName: 'PH7' },
  232: { physical: 21, portName: 'PH8' },
  71:  { physical: 22, portName: 'PC7' },
  230: { physical: 23, portName: 'PH6' },
  233: { physical: 24, portName: 'PH9' },
  74:  { physical: 26, portName: 'PC10' },
};

export function normalizeBoardProfile(raw?: string | null): BoardProfileId {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'rpi' || val === 'raspberrypi' || val === 'raspberry_pi') return 'rpi';
  if (val === 'orangepi_one' || val === 'orangepi' || val === 'orangepi_pc' || val === 'orangepi_lite') {
    return 'orangepi_one';
  }
  if (val === 'orangepi_zero3' || val === 'orangepi_zero2' || val === 'orangepi_zero2w') {
    return 'orangepi_zero3';
  }
  if (val === 'generic_sbc' || val === 'nanopi' || val === 'bananapi' || val === 'armbian') {
    return 'generic_sbc';
  }
  if (val === 'x86_serial' || val === 'x86' || val === 'serial') {
    return 'x86_serial';
  }
  return 'rpi';
}

export function getBoardDefaults(profileRaw?: string | null): BoardDefaults {
  const profile = normalizeBoardProfile(profileRaw);
  switch (profile) {
    case 'orangepi_one':
      return {
        profile: 'orangepi_one',
        label: 'Orange Pi One / PC / Lite (Allwinner H3)',
        gpioBackend: 'gpiod',
        coinGpio: 6,     // PA6 (Pin 7, EINT6)
        inhibitGpio: 1,  // PA1 (Pin 11)
        buttonGpio: 0,   // PA0 (Pin 13, EINT0)
      };
    case 'orangepi_zero3':
      return {
        profile: 'orangepi_zero3',
        label: 'Orange Pi Zero 3 / Zero 2 (Allwinner H618)',
        gpioBackend: 'gpiod',
        coinGpio: 73,    // PC9 (Pin 7)
        inhibitGpio: 70, // PC6 (Pin 11)
        buttonGpio: 69,  // PC5 (Pin 13)
      };
    case 'generic_sbc':
      return {
        profile: 'generic_sbc',
        label: 'Generic Linux SBC (libgpiod)',
        gpioBackend: 'gpiod',
        coinGpio: 4,
        inhibitGpio: 17,
        buttonGpio: 27,
      };
    case 'x86_serial':
      return {
        profile: 'x86_serial',
        label: 'x86 / Mini PC (USB ESP32 Coin Bridge)',
        gpioBackend: 'serial',
        coinGpio: 4,
        inhibitGpio: 17,
        buttonGpio: 27,
      };
    case 'rpi':
    default:
      return {
        profile: 'rpi',
        label: 'Raspberry Pi (40-Pin BCM Header)',
        gpioBackend: 'auto',
        coinGpio: 4,
        inhibitGpio: 17,
        buttonGpio: 27,
      };
  }
}

export function resolvePinForBoard(gpioLine: number, boardProfileRaw?: string | null): BoardPinResolution {
  const profile = normalizeBoardProfile(boardProfileRaw);

  if (profile === 'orangepi_one') {
    const entry = ORANGEPI_ONE_PINS[gpioLine];
    return {
      bcm: gpioLine,
      physical: entry ? entry.physical : gpioLine,
      portName: entry?.portName,
    };
  }

  if (profile === 'orangepi_zero3') {
    const entry = ORANGEPI_ZERO3_PINS[gpioLine];
    return {
      bcm: gpioLine,
      physical: entry ? entry.physical : gpioLine,
      portName: entry?.portName,
    };
  }

  if (profile === 'rpi') {
    return {
      bcm: gpioLine,
      physical: RPI_BCM_TO_PHYSICAL[gpioLine] ?? gpioLine,
    };
  }

  return {
    bcm: gpioLine,
    physical: gpioLine,
  };
}

export function detectBoardInfo(): DetectedBoardInfo {
  const arch = process.arch;
  let model = '';

  if (process.platform === 'linux') {
    const modelPaths = ['/proc/device-tree/model', '/sys/firmware/devicetree/base/model'];
    for (const p of modelPaths) {
      try {
        if (fs.existsSync(p)) {
          model = fs.readFileSync(p, 'utf8').replace(/\0/g, '').trim();
          if (model) break;
        }
      } catch {}
    }
  }

  const lower = model.toLowerCase();
  let profile: BoardProfileId = 'rpi';

  if (lower.includes('raspberry pi')) {
    profile = 'rpi';
  } else if (
    lower.includes('orange pi zero 3') ||
    lower.includes('orange pi zero 2') ||
    lower.includes('orangepi zero3') ||
    lower.includes('orangepi zero2') ||
    lower.includes('h616') ||
    lower.includes('h618')
  ) {
    profile = 'orangepi_zero3';
  } else if (
    lower.includes('orange pi one') ||
    lower.includes('orange pi pc') ||
    lower.includes('orange pi lite') ||
    lower.includes('orange pi plus') ||
    lower.includes('orangepi') ||
    lower.includes('sun8i-h3')
  ) {
    profile = 'orangepi_one';
  } else if (lower.includes('nanopi') || lower.includes('banana pi') || lower.includes('radxa') || lower.includes('rock')) {
    profile = 'generic_sbc';
  } else if (process.platform === 'linux' && (arch === 'x64' || arch === 'ia32') && !model) {
    profile = 'x86_serial';
  }

  return {
    model: model || (arch === 'x64' ? 'x86_64 Linux Host' : `${process.platform} (${arch})`),
    profile,
    arch,
  };
}
