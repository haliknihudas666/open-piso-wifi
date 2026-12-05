export type BoardProfileId =
  | 'rpi'
  | 'orangepi_one'
  | 'orangepi_zero3'
  | 'generic_sbc'
  | 'x86_serial';

export type PinType =
  | 'gpio'
  | 'gpio_output_only'
  | 'power3v3'
  | 'power5v'
  | 'ground'
  | 'reserved_i2c'
  | 'reserved_spi'
  | 'reserved_uart'
  | 'reserved_eeprom'
  | 'id_sc'
  | 'id_sd';

export interface BoardPin {
  physical: number;
  gpio: number | null;
  bcm: number | null; // Alias of gpio for backwards compatibility
  wiringPi: number | null;
  portName?: string;
  name: string;
  type: PinType;
  interruptCapable: boolean;
}

export interface BoardDefinition {
  id: BoardProfileId;
  label: string;
  shortLabel: string;
  soc: string;
  pinCount: 40 | 26 | 0;
  gpioLabel: string; // e.g., "BCM" | "GPIO"
  defaultBackend: 'auto' | 'gpiozero' | 'gpiod' | 'serial';
  defaultCoinGpio: number;
  defaultInhibitGpio: number;
  defaultButtonGpio: number;
  orientationNote: string;
  pins: BoardPin[];
}

function makePin(
  physical: number,
  gpio: number | null,
  name: string,
  type: PinType,
  opts?: { wiringPi?: number | null; portName?: string; interruptCapable?: boolean }
): BoardPin {
  const defaultIrq = gpio !== null && type !== 'gpio_output_only';
  return {
    physical,
    gpio,
    bcm: gpio,
    wiringPi: opts?.wiringPi ?? null,
    portName: opts?.portName,
    name,
    type,
    interruptCapable: opts?.interruptCapable ?? defaultIrq,
  };
}

// Full 40-pin Raspberry Pi J8 header definition
export const PI_PINS: BoardPin[] = [
  makePin(1,  null, '3.3V Power',       'power3v3'),
  makePin(2,  null, '5V Power',         'power5v'),
  makePin(3,  2,    'SDA1 (I2C)',       'reserved_i2c',    { wiringPi: 8, portName: 'GPIO 2' }),
  makePin(4,  null, '5V Power',         'power5v'),
  makePin(5,  3,    'SCL1 (I2C)',       'reserved_i2c',    { wiringPi: 9, portName: 'GPIO 3' }),
  makePin(6,  null, 'Ground',           'ground'),
  makePin(7,  4,    'GPIO_GCLK',        'gpio',            { wiringPi: 7, portName: 'GPIO 4' }),
  makePin(8,  14,   'TXD0 (UART)',      'reserved_uart',   { wiringPi: 15, portName: 'GPIO 14' }),
  makePin(9,  null, 'Ground',           'ground'),
  makePin(10, 15,   'RXD0 (UART)',      'reserved_uart',   { wiringPi: 16, portName: 'GPIO 15' }),
  makePin(11, 17,   'GPIO_GEN0',        'gpio',            { wiringPi: 0, portName: 'GPIO 17' }),
  makePin(12, 18,   'GPIO_GEN1',        'gpio',            { wiringPi: 1, portName: 'GPIO 18' }),
  makePin(13, 27,   'GPIO_GEN2',        'gpio',            { wiringPi: 2, portName: 'GPIO 27' }),
  makePin(14, null, 'Ground',           'ground'),
  makePin(15, 22,   'GPIO_GEN3',        'gpio',            { wiringPi: 3, portName: 'GPIO 22' }),
  makePin(16, 23,   'GPIO_GEN4',        'gpio',            { wiringPi: 4, portName: 'GPIO 23' }),
  makePin(17, null, '3.3V Power',       'power3v3'),
  makePin(18, 24,   'GPIO_GEN5',        'gpio',            { wiringPi: 5, portName: 'GPIO 24' }),
  makePin(19, 10,   'MOSI (SPI)',       'reserved_spi',    { wiringPi: 12, portName: 'GPIO 10' }),
  makePin(20, null, 'Ground',           'ground'),
  makePin(21, 9,    'MISO (SPI)',       'reserved_spi',    { wiringPi: 13, portName: 'GPIO 9' }),
  makePin(22, 25,   'GPIO_GEN6',        'gpio',            { wiringPi: 6, portName: 'GPIO 25' }),
  makePin(23, 11,   'SCLK (SPI)',       'reserved_spi',    { wiringPi: 14, portName: 'GPIO 11' }),
  makePin(24, 8,    'CE0 (SPI)',        'reserved_spi',    { wiringPi: 10, portName: 'GPIO 8' }),
  makePin(25, null, 'Ground',           'ground'),
  makePin(26, 7,    'CE1 (SPI)',        'reserved_spi',    { wiringPi: 11, portName: 'GPIO 7' }),
  makePin(27, 0,    'SDA0 (I2C EEPROM)','reserved_eeprom', { wiringPi: 30, portName: 'GPIO 0' }),
  makePin(28, 1,    'SCL0 (I2C EEPROM)','reserved_eeprom', { wiringPi: 31, portName: 'GPIO 1' }),
  makePin(29, 5,    'GPIO_5',           'gpio',            { wiringPi: 21, portName: 'GPIO 5' }),
  makePin(30, null, 'Ground',           'ground'),
  makePin(31, 6,    'GPIO_6',           'gpio',            { wiringPi: 22, portName: 'GPIO 6' }),
  makePin(32, 12,   'GPIO_12 (PWM0)',   'gpio',            { wiringPi: 26, portName: 'GPIO 12' }),
  makePin(33, 13,   'GPIO_13 (PWM1)',   'gpio',            { wiringPi: 23, portName: 'GPIO 13' }),
  makePin(34, null, 'Ground',           'ground'),
  makePin(35, 19,   'GPIO_19 (MISO)',   'gpio',            { wiringPi: 24, portName: 'GPIO 19' }),
  makePin(36, 16,   'GPIO_16',          'gpio',            { wiringPi: 27, portName: 'GPIO 16' }),
  makePin(37, 26,   'GPIO_26',          'gpio',            { wiringPi: 25, portName: 'GPIO 26' }),
  makePin(38, 20,   'GPIO_20',          'gpio',            { wiringPi: 28, portName: 'GPIO 20' }),
  makePin(39, null, 'Ground',           'ground'),
  makePin(40, 21,   'GPIO_21',          'gpio',            { wiringPi: 29, portName: 'GPIO 21' }),
];

// Full 40-pin Orange Pi One / PC / Lite / Plus (Allwinner H3) header definition
// Only PA* (0..21) and PG* (192..205) support hardware edge interrupts (EINT) on H3.
// PC* (64..71) and PD14 (110) are output/polling only (no EINT).
export const ORANGEPI_ONE_PINS: BoardPin[] = [
  makePin(1,  null, '3.3V Power',               'power3v3'),
  makePin(2,  null, '5V Power (VCC-5V)',        'power5v'),
  makePin(3,  12,   'PA12 (TWI0_SDA / EINT12)', 'reserved_i2c',     { portName: 'PA12', interruptCapable: true }),
  makePin(4,  null, '5V Power (VCC-5V)',        'power5v'),
  makePin(5,  11,   'PA11 (TWI0_SCK / EINT11)', 'reserved_i2c',     { portName: 'PA11', interruptCapable: true }),
  makePin(6,  null, 'Ground',                   'ground'),
  makePin(7,  6,    'PA6 (PWM1 / EINT6)',       'gpio',             { portName: 'PA6',  interruptCapable: true }),
  makePin(8,  13,   'PA13 (UART3_TX / EINT13)', 'reserved_uart',    { portName: 'PA13', interruptCapable: true }),
  makePin(9,  null, 'Ground',                   'ground'),
  makePin(10, 14,   'PA14 (UART3_RX / EINT14)', 'reserved_uart',    { portName: 'PA14', interruptCapable: true }),
  makePin(11, 1,    'PA1 (UART2_RX / EINT1)',   'gpio',             { portName: 'PA1',  interruptCapable: true }),
  makePin(12, 110,  'PD14 (Output Only, No IRQ)','gpio_output_only',{ portName: 'PD14', interruptCapable: false }),
  makePin(13, 0,    'PA0 (UART2_TX / EINT0)',   'gpio',             { portName: 'PA0',  interruptCapable: true }),
  makePin(14, null, 'Ground',                   'ground'),
  makePin(15, 3,    'PA3 (UART2_CTS / EINT3)',  'gpio',             { portName: 'PA3',  interruptCapable: true }),
  makePin(16, 68,   'PC4 (Output Only, No IRQ)','gpio_output_only', { portName: 'PC4',  interruptCapable: false }),
  makePin(17, null, '3.3V Power',               'power3v3'),
  makePin(18, 71,   'PC7 (Output Only, No IRQ)','gpio_output_only', { portName: 'PC7',  interruptCapable: false }),
  makePin(19, 64,   'PC0 (SPI0_MOSI, No IRQ)',  'gpio_output_only', { portName: 'PC0',  interruptCapable: false }),
  makePin(20, null, 'Ground',                   'ground'),
  makePin(21, 65,   'PC1 (SPI0_MISO, No IRQ)',  'gpio_output_only', { portName: 'PC1',  interruptCapable: false }),
  makePin(22, 2,    'PA2 (UART2_RTS / EINT2)',  'gpio',             { portName: 'PA2',  interruptCapable: true }),
  makePin(23, 66,   'PC2 (SPI0_CLK, No IRQ)',   'gpio_output_only', { portName: 'PC2',  interruptCapable: false }),
  makePin(24, 67,   'PC3 (SPI0_CS, No IRQ)',    'gpio_output_only', { portName: 'PC3',  interruptCapable: false }),
  makePin(25, null, 'Ground',                   'ground'),
  makePin(26, 21,   'PA21 (PCM0_DIN / EINT21)', 'gpio',             { portName: 'PA21', interruptCapable: true }),
  makePin(27, 19,   'PA19 (TWI1_SDA / EINT19)', 'reserved_i2c',     { portName: 'PA19', interruptCapable: true }),
  makePin(28, 18,   'PA18 (TWI1_SCK / EINT18)', 'reserved_i2c',     { portName: 'PA18', interruptCapable: true }),
  makePin(29, 7,    'PA7 (SIM_CLK / EINT7)',    'gpio',             { portName: 'PA7',  interruptCapable: true }),
  makePin(30, null, 'Ground',                   'ground'),
  makePin(31, 8,    'PA8 (SIM_DATA / EINT8)',   'gpio',             { portName: 'PA8',  interruptCapable: true }),
  makePin(32, 200,  'PG8 (UART1_RTS / EINT8)',  'gpio',             { portName: 'PG8',  interruptCapable: true }),
  makePin(33, 9,    'PA9 (SIM_RST / EINT9)',    'gpio',             { portName: 'PA9',  interruptCapable: true }),
  makePin(34, null, 'Ground',                   'ground'),
  makePin(35, 10,   'PA10 (SIM_DET / EINT10)',  'gpio',             { portName: 'PA10', interruptCapable: true }),
  makePin(36, 201,  'PG9 (UART1_CTS / EINT9)',  'gpio',             { portName: 'PG9',  interruptCapable: true }),
  makePin(37, 20,   'PA20 (PCM0_DOUT / EINT20)','gpio',             { portName: 'PA20', interruptCapable: true }),
  makePin(38, 198,  'PG6 (UART1_TX / EINT6)',   'gpio',             { portName: 'PG6',  interruptCapable: true }),
  makePin(39, null, 'Ground',                   'ground'),
  makePin(40, 199,  'PG7 (UART1_RX / EINT7)',   'gpio',             { portName: 'PG7',  interruptCapable: true }),
];

// Full 26-pin Orange Pi Zero 3 / Zero 2 (Allwinner H618 / H616) header definition
export const ORANGEPI_ZERO3_PINS: BoardPin[] = [
  makePin(1,  null, '3.3V Power',       'power3v3'),
  makePin(2,  null, '5V Power',         'power5v'),
  makePin(3,  229,  'PH5 (I2C3_SDA)',   'reserved_i2c',  { portName: 'PH5',  interruptCapable: true }),
  makePin(4,  null, '5V Power',         'power5v'),
  makePin(5,  228,  'PH4 (I2C3_SCK)',   'reserved_i2c',  { portName: 'PH4',  interruptCapable: true }),
  makePin(6,  null, 'Ground',           'ground'),
  makePin(7,  73,   'PC9 (GPIO / EINT)','gpio',          { portName: 'PC9',  interruptCapable: true }),
  makePin(8,  226,  'PH2 (UART5_TX)',   'reserved_uart', { portName: 'PH2',  interruptCapable: true }),
  makePin(9,  null, 'Ground',           'ground'),
  makePin(10, 227,  'PH3 (UART5_RX)',   'reserved_uart', { portName: 'PH3',  interruptCapable: true }),
  makePin(11, 70,   'PC6 (GPIO / EINT)','gpio',          { portName: 'PC6',  interruptCapable: true }),
  makePin(12, 75,   'PC11 (GPIO / EINT)','gpio',         { portName: 'PC11', interruptCapable: true }),
  makePin(13, 69,   'PC5 (GPIO / EINT)','gpio',          { portName: 'PC5',  interruptCapable: true }),
  makePin(14, null, 'Ground',           'ground'),
  makePin(15, 72,   'PC8 (GPIO / EINT)','gpio',          { portName: 'PC8',  interruptCapable: true }),
  makePin(16, 79,   'PC15 (GPIO / EINT)','gpio',         { portName: 'PC15', interruptCapable: true }),
  makePin(17, null, '3.3V Power',       'power3v3'),
  makePin(18, 78,   'PC14 (GPIO / EINT)','gpio',         { portName: 'PC14', interruptCapable: true }),
  makePin(19, 231,  'PH7 (SPI1_MOSI)',  'reserved_spi',  { portName: 'PH7',  interruptCapable: true }),
  makePin(20, null, 'Ground',           'ground'),
  makePin(21, 232,  'PH8 (SPI1_MISO)',  'reserved_spi',  { portName: 'PH8',  interruptCapable: true }),
  makePin(22, 71,   'PC7 (GPIO / EINT)','gpio',          { portName: 'PC7',  interruptCapable: true }),
  makePin(23, 230,  'PH6 (SPI1_CLK)',   'reserved_spi',  { portName: 'PH6',  interruptCapable: true }),
  makePin(24, 233,  'PH9 (SPI1_CS0)',   'reserved_spi',  { portName: 'PH9',  interruptCapable: true }),
  makePin(25, null, 'Ground',           'ground'),
  makePin(26, 74,   'PC10 (SPI1_CS1)',  'gpio',          { portName: 'PC10', interruptCapable: true }),
];

export const BOARD_PROFILES: Record<BoardProfileId, BoardDefinition> = {
  rpi: {
    id: 'rpi',
    label: 'Raspberry Pi (40-Pin BCM Header)',
    shortLabel: 'Raspberry Pi',
    soc: 'Broadcom BCM2837 / BCM2711 / BCM2712',
    pinCount: 40,
    gpioLabel: 'BCM',
    defaultBackend: 'auto',
    defaultCoinGpio: 4,
    defaultInhibitGpio: 17,
    defaultButtonGpio: 27,
    orientationNote: 'Pin 1 (3.3V square pad) is top-left when USB ports point down.',
    pins: PI_PINS,
  },
  orangepi_one: {
    id: 'orangepi_one',
    label: 'Orange Pi One / PC / Lite (Allwinner H3)',
    shortLabel: 'Orange Pi One (H3)',
    soc: 'Allwinner H3 (ARMv7)',
    pinCount: 40,
    gpioLabel: 'GPIO',
    defaultBackend: 'gpiod',
    defaultCoinGpio: 6,
    defaultInhibitGpio: 1,
    defaultButtonGpio: 0,
    orientationNote:
      'Locate the white/square Pin 1 pad on the PCB silkscreen (3.3V) before wiring — Orange Pi One headers sit at the board edge. Use PA* or PG* pins for Coin Input (PC* and PD14 have no hardware edge IRQ on H3).',
    pins: ORANGEPI_ONE_PINS,
  },
  orangepi_zero3: {
    id: 'orangepi_zero3',
    label: 'Orange Pi Zero 3 / Zero 2 (Allwinner H618)',
    shortLabel: 'Orange Pi Zero 3',
    soc: 'Allwinner H618 / H616',
    pinCount: 26,
    gpioLabel: 'GPIO',
    defaultBackend: 'gpiod',
    defaultCoinGpio: 73,
    defaultInhibitGpio: 70,
    defaultButtonGpio: 69,
    orientationNote: '26-pin header — verify Pin 1 (3.3V square pad) on the board silkscreen.',
    pins: ORANGEPI_ZERO3_PINS,
  },
  generic_sbc: {
    id: 'generic_sbc',
    label: 'Generic Linux SBC (NanoPi / Banana Pi / Armbian libgpiod)',
    shortLabel: 'Generic SBC',
    soc: 'Linux libgpiod (/dev/gpiochip*)',
    pinCount: 0,
    gpioLabel: 'Line',
    defaultBackend: 'gpiod',
    defaultCoinGpio: 4,
    defaultInhibitGpio: 17,
    defaultButtonGpio: 27,
    orientationNote: 'Run `gpioinfo` on the board via SSH to check exact gpiochip line offsets.',
    pins: [],
  },
  x86_serial: {
    id: 'x86_serial',
    label: 'x86 / Mini PC (USB ESP32 Coin Bridge)',
    shortLabel: 'x86 USB Serial',
    soc: 'x86_64 + ESP32 USB Serial Bridge',
    pinCount: 0,
    gpioLabel: 'ESP32',
    defaultBackend: 'serial',
    defaultCoinGpio: 4,
    defaultInhibitGpio: 17,
    defaultButtonGpio: 27,
    orientationNote: 'Coin and Inhibit pins are handled on the connected ESP32 over USB serial.',
    pins: [],
  },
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

export function getBoardDefinition(raw?: string | null): BoardDefinition {
  return BOARD_PROFILES[normalizeBoardProfile(raw)];
}

export function findPinByGpio(boardProfile: string | null | undefined, gpio: number | null | undefined): BoardPin | undefined {
  if (gpio === null || gpio === undefined || !Number.isFinite(gpio)) return undefined;
  const def = getBoardDefinition(boardProfile);
  return def.pins.find((p) => p.gpio === gpio);
}

export function formatPinDisplay(boardProfile: string | null | undefined, gpio: number | null | undefined): {
  primary: string;
  secondary: string;
} {
  const def = getBoardDefinition(boardProfile);
  if (gpio === null || gpio === undefined || !Number.isFinite(gpio)) {
    return { primary: '—', secondary: '—' };
  }
  const pin = findPinByGpio(boardProfile, gpio);
  if (def.id === 'rpi') {
    return {
      primary: `BCM ${gpio}`,
      secondary: pin ? `Pin ${pin.physical}` : 'Pin ?',
    };
  }
  if (pin?.portName) {
    return {
      primary: `${pin.portName} (GPIO ${gpio})`,
      secondary: `Pin ${pin.physical}`,
    };
  }
  return {
    primary: `${def.gpioLabel} ${gpio}`,
    secondary: pin ? `Pin ${pin.physical}` : 'Manual line',
  };
}
