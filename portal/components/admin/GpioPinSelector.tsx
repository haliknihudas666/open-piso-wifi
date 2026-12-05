'use client';

import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Cpu,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  X,
  ExternalLink,
  Maximize2,
  Check,
  List,
  MapPin,
  Search,
  Info,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import {
  PI_PINS,
  type BoardPin,
  getBoardDefinition,
  findPinByGpio,
  formatPinDisplay,
} from '@/lib/board-pinouts';

export { PI_PINS };

const RESERVED_TYPES = new Set([
  'reserved_i2c',
  'reserved_spi',
  'reserved_uart',
  'reserved_eeprom',
  'gpio_output_only',
]);

const RESERVED_LABELS: Record<string, string> = {
  reserved_i2c: 'I2C bus',
  reserved_spi: 'SPI bus',
  reserved_uart: 'UART serial',
  reserved_eeprom: 'I2C ID EEPROM',
  gpio_output_only: 'Output Only (No EINT hardware interrupt on H3)',
};

function getPinColor(
  pin: BoardPin,
  coinBcm: number,
  inhibitBcm: number,
  hovered: number | null
): string {
  if (pin.gpio === coinBcm) return '#f59e0b'; // amber — coin
  if (pin.gpio === inhibitBcm) return '#c084fc'; // purple — inhibit
  if (pin.physical === hovered) return '#38bdf8'; // sky — hover
  switch (pin.type) {
    case 'power3v3': return '#ef4444';
    case 'power5v': return '#f97316';
    case 'ground': return '#475569';
    case 'gpio_output_only': return '#a8a29e';
    case 'reserved_i2c':
    case 'reserved_spi':
    case 'reserved_uart':
    case 'reserved_eeprom': return '#78716c';
    default: return '#22c55e';
  }
}

interface GpioPinSelectorProps {
  coinBcm: number;
  inhibitBcm: number;
  boardProfile?: string;
  onChange: (coinBcm: number, inhibitBcm: number) => void;
}

export function GpioPinSelector({
  coinBcm,
  inhibitBcm,
  boardProfile = 'rpi',
  onChange,
}: GpioPinSelectorProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [assignMode, setAssignMode] = useState<'coin' | 'inhibit'>('coin');
  const [hoveredPhysical, setHoveredPhysical] = useState<number | null>(null);
  const [selectedPhysical, setSelectedPhysical] = useState<number | null>(null);
  const [shakePin, setShakePin] = useState<number | null>(null);
  const [assignWarning, setAssignWarning] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1.25);
  const [viewTab, setViewTab] = useState<'diagram' | 'list'>('diagram');
  const [searchFilter, setSearchFilter] = useState('');
  const [listCategory, setListCategory] = useState<'all' | 'safe' | 'assigned'>('all');

  const board = getBoardDefinition(boardProfile);
  const pins = board.pins;
  const hasHeaderMap = pins.length > 0;

  const coinPin = findPinByGpio(board.id, coinBcm);
  const inhibitPin = findPinByGpio(board.id, inhibitBcm);
  const coinDisplay = formatPinDisplay(board.id, coinBcm);
  const inhibitDisplay = formatPinDisplay(board.id, inhibitBcm);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isModalOpen) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  const openModal = (mode: 'coin' | 'inhibit') => {
    setAssignMode(mode);
    setAssignWarning(null);
    setSelectedPhysical(mode === 'coin' ? coinPin?.physical ?? null : inhibitPin?.physical ?? null);
    setIsModalOpen(true);
  };

  const triggerPinShake = (physical: number, msg: string) => {
    setShakePin(physical);
    setAssignWarning(msg);
    setTimeout(() => setShakePin(null), 600);
  };

  const handlePinClick = (pin: BoardPin) => {
    if (pin.gpio === null) return;
    setSelectedPhysical(pin.physical);
    setAssignWarning(null);

    const newGpio = pin.gpio;
    if (assignMode === 'coin') {
      if (!pin.interruptCapable) {
        triggerPinShake(
          pin.physical,
          `${pin.portName || pin.name} does not support hardware edge interrupts (EINT). Choose a green PA* or PG* pin for Coin Input.`
        );
        return;
      }
      if (newGpio === inhibitBcm) {
        triggerPinShake(pin.physical, 'Coin Input and Inhibit Output cannot share the same pin.');
        return;
      }
      onChange(newGpio, inhibitBcm);
    } else {
      if (newGpio === coinBcm) {
        triggerPinShake(pin.physical, 'Coin Input and Inhibit Output cannot share the same pin.');
        return;
      }
      onChange(coinBcm, newGpio);
    }
  };

  const activeInspectPin =
    pins.find((p) => p.physical === (hoveredPhysical ?? selectedPhysical)) ??
    (assignMode === 'coin' ? coinPin : inhibitPin) ??
    null;

  const pairs: [BoardPin, BoardPin][] = [];
  for (let i = 0; i + 1 < pins.length; i += 2) {
    pairs.push([pins[i], pins[i + 1]]);
  }

  const rowCount = pairs.length;
  const svgHeight = Math.max(240, 88 + rowCount * 32);
  const boardHeight = svgHeight - 24;

  const filteredPins = pins.filter((p) => {
    if (listCategory === 'safe' && p.type !== 'gpio') return false;
    if (listCategory === 'assigned' && p.gpio !== coinBcm && p.gpio !== inhibitBcm) return false;
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    return (
      p.physical.toString().includes(q) ||
      (p.gpio !== null && p.gpio.toString().includes(q)) ||
      (p.portName && p.portName.toLowerCase().includes(q)) ||
      p.name.toLowerCase().includes(q) ||
      (p.wiringPi !== null && p.wiringPi.toString().includes(q))
    );
  });

  if (board.id === 'x86_serial') {
    return (
      <div className="p-3.5 rounded-xl bg-white dark:bg-[#1c241f] border-2 border-black dark:border-[#4a6052] shadow-neo-sm flex items-start gap-3">
        <div className="p-2 rounded-xl bg-[#7dd3fc] text-black border-2 border-black shrink-0">
          <Info className="w-4 h-4" />
        </div>
        <div className="text-xs">
          <div className="font-black text-black dark:text-white">USB ESP32 Coin Bridge Active</div>
          <p className="text-neutral-600 dark:text-[#b7c6c2] font-semibold mt-0.5">
            {board.orientationNote} No host SBC GPIO header pins are required in x86 Serial mode.
          </p>
        </div>
      </div>
    );
  }

  if (!hasHeaderMap) {
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-[#ffe17c] text-black border-2 border-black shadow-neo-sm">
            <label className="block text-[10px] font-black uppercase tracking-wider text-neutral-800 mb-1">
              Coin Input GPIO Line (libgpiod offset)
            </label>
            <Input
              type="number"
              min={0}
              max={512}
              value={coinBcm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v) && v >= 0 && v <= 512 && v !== inhibitBcm) {
                  onChange(v, inhibitBcm);
                }
              }}
            />
          </div>
          <div className="p-3.5 rounded-xl bg-[#e9d5ff] text-purple-950 border-2 border-black shadow-neo-sm">
            <label className="block text-[10px] font-black uppercase tracking-wider text-purple-900 mb-1">
              Inhibit Output GPIO Line (libgpiod offset)
            </label>
            <Input
              type="number"
              min={0}
              max={512}
              value={inhibitBcm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isInteger(v) && v >= 0 && v <= 512 && v !== coinBcm) {
                  onChange(coinBcm, v);
                }
              }}
            />
          </div>
        </div>
        <div className="p-2.5 rounded-xl bg-white dark:bg-[#1c241f] border-2 border-black dark:border-[#4a6052] text-[11px] font-bold text-neutral-600 dark:text-[#b7c6c2]">
          Tip: {board.orientationNote}
        </div>
      </div>
    );
  }

  const formatSvgPinLabel = (pin: BoardPin): string => {
    if (pin.gpio === null) return pin.name;
    if (board.id === 'rpi') return `BCM ${pin.gpio}`;
    if (pin.portName) return `${pin.portName} (${pin.gpio})`;
    return `${board.gpioLabel} ${pin.gpio}`;
  };

  return (
    <div className="space-y-3">
      {/* Current assignment summary cards - Clickable to open modal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => openModal('coin')}
          className="flex items-center justify-between p-3.5 rounded-xl bg-[#ffe17c] text-black border-2 border-black shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px] transition-all text-left group cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-400 border-2 border-black flex items-center justify-center font-black text-black shrink-0 shadow-neo-sm text-base">
              🪙
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-black uppercase tracking-wider text-neutral-800">
                Coin Input Pin
              </div>
              <div className="text-sm font-black font-display text-black truncate">
                {coinDisplay.primary}{' '}
                <span className="text-xs font-bold text-neutral-800">
                  ({coinDisplay.secondary})
                </span>
              </div>
              <div className="text-[11px] font-bold text-neutral-700 truncate">
                {coinPin?.name ?? '—'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black text-[#ffe17c] text-xs font-black shrink-0 ml-2 group-hover:scale-105 transition-transform">
            <span>Change</span>
            <ExternalLink className="w-3 h-3" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => openModal('inhibit')}
          className="flex items-center justify-between p-3.5 rounded-xl bg-[#e9d5ff] text-purple-950 border-2 border-black shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px] transition-all text-left group cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-purple-400 border-2 border-black flex items-center justify-center font-black text-white shrink-0 shadow-neo-sm text-base">
              🔒
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-black uppercase tracking-wider text-purple-900">
                Inhibit Output Pin
              </div>
              <div className="text-sm font-black font-display text-purple-950 truncate">
                {inhibitDisplay.primary}{' '}
                <span className="text-xs font-bold text-purple-900">
                  ({inhibitDisplay.secondary})
                </span>
              </div>
              <div className="text-[11px] font-bold text-purple-800 truncate">
                {inhibitPin?.name ?? '—'}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black text-[#e9d5ff] text-xs font-black shrink-0 ml-2 group-hover:scale-105 transition-transform">
            <span>Change</span>
            <ExternalLink className="w-3 h-3" />
          </div>
        </button>
      </div>

      {/* Quick Action Button to open Modal */}
      <button
        type="button"
        onClick={() => openModal('coin')}
        className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border-2 border-black bg-white dark:bg-[#1c241f] text-black dark:text-white font-extrabold text-xs shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px] transition-all cursor-pointer"
      >
        <Cpu className="w-4 h-4 text-amber-500" />
        <span>Open {board.shortLabel} {board.pinCount}-Pin GPIO Interactive Map</span>
        <Maximize2 className="w-3.5 h-3.5 ml-1 text-neutral-500" />
      </button>

      {/* FULL INTERACTIVE ZOOMABLE GPIO PINOUT MODAL */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 md:p-6 animate-in fade-in duration-150">
          <div className="w-full max-w-4xl max-h-[94vh] bg-white dark:bg-[#171e19] border-2 border-black dark:border-[#4a6052] rounded-2xl shadow-neo-xl flex flex-col overflow-hidden text-black dark:text-white">
            {/* Modal Header */}
            <div className="p-4 sm:px-6 border-b-2 border-black dark:border-[#4a6052] flex items-center justify-between gap-3 bg-[#f8f6ee] dark:bg-[#111713] shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-[#ffe17c] text-black border-2 border-black shadow-neo-sm shrink-0">
                  <Cpu className="w-5 h-5 stroke-[2.5]" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black font-display tracking-tight text-black dark:text-white flex items-center gap-2">
                    <span>{board.shortLabel} {board.pinCount}-Pin GPIO Interactive Pinout</span>
                  </h3>
                  <p className="text-xs font-bold text-neutral-600 dark:text-[#b7c6c2]">
                    {board.soc} — {board.orientationNote}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 rounded-xl border-2 border-black bg-[#ff5f57] text-black shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px] transition-all cursor-pointer shrink-0"
                title="Close Modal"
              >
                <X className="w-4 h-4 stroke-[3]" />
              </button>
            </div>

            {/* Modal Sub-Header Toolbar */}
            <div className="p-3 sm:px-6 bg-white dark:bg-[#171e19] border-b-2 border-black dark:border-[#4a6052] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-black uppercase text-neutral-600 dark:text-[#b7c6c2] tracking-wider shrink-0">
                  Assigning to:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAssignMode('coin');
                    setAssignWarning(null);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    assignMode === 'coin'
                      ? 'bg-[#ffe17c] text-black border-2 border-black shadow-neo-sm'
                      : 'bg-[#f8f6ee] dark:bg-[#111713] border-2 border-black dark:border-[#4a6052] text-neutral-600 dark:text-[#b7c6c2]'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-black" />
                  <span>🪙 Coin Input ({coinDisplay.primary})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssignMode('inhibit');
                    setAssignWarning(null);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    assignMode === 'inhibit'
                      ? 'bg-[#e9d5ff] text-purple-950 border-2 border-black shadow-neo-sm'
                      : 'bg-[#f8f6ee] dark:bg-[#111713] border-2 border-black dark:border-[#4a6052] text-neutral-600 dark:text-[#b7c6c2]'
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-purple-500 border border-black" />
                  <span>🔒 Inhibit Out ({inhibitDisplay.primary})</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center p-0.5 rounded-xl border-2 border-black dark:border-[#4a6052] bg-[#f8f6ee] dark:bg-[#111713]">
                  <button
                    type="button"
                    onClick={() => setViewTab('diagram')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                      viewTab === 'diagram'
                        ? 'bg-black text-white dark:bg-[#ffe17c] dark:text-black shadow-neo-sm'
                        : 'text-neutral-600 dark:text-[#b7c6c2]'
                    }`}
                  >
                    <MapPin className="w-3 h-3" />
                    <span>Map View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewTab('list')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                      viewTab === 'list'
                        ? 'bg-black text-white dark:bg-[#ffe17c] dark:text-black shadow-neo-sm'
                        : 'text-neutral-600 dark:text-[#b7c6c2]'
                    }`}
                  >
                    <List className="w-3 h-3" />
                    <span>Table List</span>
                  </button>
                </div>

                {viewTab === 'diagram' && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                      disabled={zoom <= 0.75}
                      className="p-1.5 rounded-lg border-2 border-black bg-white dark:bg-[#1c241f] text-black dark:text-white shadow-neo-sm disabled:opacity-40 cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-2 py-1 rounded-lg border-2 border-black bg-[#f8f6ee] dark:bg-[#111713] text-[11px] font-mono font-black text-black dark:text-white">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                      disabled={zoom >= 2.5}
                      className="p-1.5 rounded-lg border-2 border-black bg-white dark:bg-[#1c241f] text-black dark:text-white shadow-neo-sm disabled:opacity-40 cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1.0)}
                      className="p-1.5 rounded-lg border-2 border-black bg-white dark:bg-[#1c241f] text-black dark:text-white shadow-neo-sm cursor-pointer"
                      title="Reset Zoom to 100%"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {assignWarning && (
              <div className="mx-4 mt-3 p-2.5 rounded-xl bg-[#ff5f57] text-black border-2 border-black text-xs font-bold flex items-center gap-2 shrink-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{assignWarning}</span>
              </div>
            )}

            {/* Modal Body */}
            <div className="flex-1 overflow-auto bg-[#f8f6ee] dark:bg-[#111713] p-4 sm:p-6 flex flex-col items-center min-h-[350px]">
              {viewTab === 'diagram' && (
                <div className="w-full flex flex-col items-center">
                  <div
                    className="transition-transform duration-150 ease-out origin-top flex justify-center py-2"
                    style={{ transform: `scale(${zoom})` }}
                  >
                    <svg
                      viewBox={`0 0 540 ${svgHeight}`}
                      width={540}
                      height={svgHeight}
                      className="select-none drop-shadow-md"
                      style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
                    >
                      <rect
                        x="170"
                        y="12"
                        width="88"
                        height={boardHeight}
                        rx="12"
                        fill="#1c241f"
                        stroke="#000000"
                        strokeWidth="3"
                      />

                      <text x="214" y="28" textAnchor="middle" fill="#64748b" fontSize="8" fontWeight="bold">
                        ▲ PIN 1 & 2
                      </text>
                      <text x="214" y={svgHeight - 20} textAnchor="middle" fill="#64748b" fontSize="8" fontWeight="bold">
                        PIN {board.pinCount - 1} & {board.pinCount} ▼
                      </text>

                      {pairs.map(([leftPin, rightPin], rowIdx) => {
                        const y = 46 + rowIdx * 32;
                        const leftClickable = leftPin.gpio !== null;
                        const rightClickable = rightPin.gpio !== null;
                        const leftColor = getPinColor(leftPin, coinBcm, inhibitBcm, hoveredPhysical);
                        const rightColor = getPinColor(rightPin, coinBcm, inhibitBcm, hoveredPhysical);
                        const leftShake = shakePin === leftPin.physical;
                        const rightShake = shakePin === rightPin.physical;

                        const leftIsCoin = leftPin.gpio === coinBcm;
                        const leftIsInhibit = leftPin.gpio === inhibitBcm;
                        const rightIsCoin = rightPin.gpio === coinBcm;
                        const rightIsInhibit = rightPin.gpio === inhibitBcm;

                        return (
                          <g key={rowIdx}>
                            {/* Left Pin (Odd) */}
                            <g
                              onClick={() => leftClickable && handlePinClick(leftPin)}
                              onMouseEnter={() => setHoveredPhysical(leftPin.physical)}
                              onMouseLeave={() => setHoveredPhysical(null)}
                              style={{ cursor: leftClickable ? 'pointer' : 'not-allowed' }}
                              className={leftShake ? 'animate-bounce' : ''}
                            >
                              {(leftIsCoin || leftIsInhibit) && (
                                <circle
                                  cx="190"
                                  cy={y}
                                  r="16"
                                  fill="none"
                                  stroke={leftIsCoin ? '#ffe17c' : '#c084fc'}
                                  strokeWidth="3"
                                  strokeDasharray={leftIsCoin ? 'none' : '3,2'}
                                />
                              )}
                              {hoveredPhysical === leftPin.physical && (
                                <circle cx="190" cy={y} r="16" fill="none" stroke="#38bdf8" strokeWidth="2" opacity="0.8" />
                              )}
                              <circle cx="190" cy={y} r="16" fill="transparent" />
                              <circle
                                cx="190"
                                cy={y}
                                r="11"
                                fill={leftColor}
                                stroke="#000000"
                                strokeWidth="2"
                                opacity={leftClickable ? 1 : 0.8}
                              />
                              <text
                                x="190"
                                y={y + 3.5}
                                textAnchor="middle"
                                fill="#000000"
                                fontSize="9"
                                fontWeight="900"
                              >
                                {leftPin.physical}
                              </text>
                              <text
                                x="160"
                                y={y + 3.5}
                                textAnchor="end"
                                fill={leftIsCoin ? '#d97706' : leftIsInhibit ? '#9333ea' : '#1e293b'}
                                fontSize="9.5"
                                fontWeight="800"
                                className="dark:fill-slate-300"
                              >
                                {formatSvgPinLabel(leftPin)}
                              </text>
                            </g>

                            {/* Right Pin (Even) */}
                            <g
                              onClick={() => rightClickable && handlePinClick(rightPin)}
                              onMouseEnter={() => setHoveredPhysical(rightPin.physical)}
                              onMouseLeave={() => setHoveredPhysical(null)}
                              style={{ cursor: rightClickable ? 'pointer' : 'not-allowed' }}
                              className={rightShake ? 'animate-bounce' : ''}
                            >
                              {(rightIsCoin || rightIsInhibit) && (
                                <circle
                                  cx="238"
                                  cy={y}
                                  r="16"
                                  fill="none"
                                  stroke={rightIsCoin ? '#ffe17c' : '#c084fc'}
                                  strokeWidth="3"
                                  strokeDasharray={rightIsCoin ? 'none' : '3,2'}
                                />
                              )}
                              {hoveredPhysical === rightPin.physical && (
                                <circle cx="238" cy={y} r="16" fill="none" stroke="#38bdf8" strokeWidth="2" opacity="0.8" />
                              )}
                              <circle cx="238" cy={y} r="16" fill="transparent" />
                              <circle
                                cx="238"
                                cy={y}
                                r="11"
                                fill={rightColor}
                                stroke="#000000"
                                strokeWidth="2"
                                opacity={rightClickable ? 1 : 0.8}
                              />
                              <text
                                x="238"
                                y={y + 3.5}
                                textAnchor="middle"
                                fill="#000000"
                                fontSize="9"
                                fontWeight="900"
                              >
                                {rightPin.physical}
                              </text>
                              <text
                                x="268"
                                y={y + 3.5}
                                textAnchor="start"
                                fill={rightIsCoin ? '#d97706' : rightIsInhibit ? '#9333ea' : '#1e293b'}
                                fontSize="9.5"
                                fontWeight="800"
                                className="dark:fill-slate-300"
                              >
                                {formatSvgPinLabel(rightPin)}
                              </text>
                            </g>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                </div>
              )}

              {viewTab === 'list' && (
                <div className="w-full space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" />
                      <input
                        type="text"
                        value={searchFilter}
                        onChange={(e) => setSearchFilter(e.target.value)}
                        placeholder={`Search by ${board.gpioLabel} #, port (e.g. PA6, PC9), physical pin...`}
                        className="w-full pl-9 pr-3 py-2 text-xs font-bold rounded-xl border-2 border-black bg-white dark:bg-[#1c241f] text-black dark:text-white shadow-neo-sm focus:outline-none focus:ring-2 focus:ring-black"
                      />
                    </div>

                    <div className="flex items-center gap-1.5 text-xs font-extrabold">
                      <button
                        type="button"
                        onClick={() => setListCategory('all')}
                        className={`px-3 py-1.5 rounded-lg border-2 border-black transition-all cursor-pointer ${
                          listCategory === 'all'
                            ? 'bg-[#ffe17c] text-black shadow-neo-sm'
                            : 'bg-white dark:bg-[#1c241f] text-neutral-600 dark:text-[#b7c6c2]'
                        }`}
                      >
                        All {board.pinCount} Pins
                      </button>
                      <button
                        type="button"
                        onClick={() => setListCategory('safe')}
                        className={`px-3 py-1.5 rounded-lg border-2 border-black transition-all cursor-pointer ${
                          listCategory === 'safe'
                            ? 'bg-[#ffe17c] text-black shadow-neo-sm'
                            : 'bg-white dark:bg-[#1c241f] text-neutral-600 dark:text-[#b7c6c2]'
                        }`}
                      >
                        Safe GPIOs Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setListCategory('assigned')}
                        className={`px-3 py-1.5 rounded-lg border-2 border-black transition-all cursor-pointer ${
                          listCategory === 'assigned'
                            ? 'bg-[#ffe17c] text-black shadow-neo-sm'
                            : 'bg-white dark:bg-[#1c241f] text-neutral-600 dark:text-[#b7c6c2]'
                        }`}
                      >
                        Assigned Pins
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border-2 border-black shadow-neo-sm">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#ffe17c] text-black font-black uppercase text-[10px] tracking-wider border-b-2 border-black">
                        <tr>
                          <th className="p-2.5">Physical Pin</th>
                          <th className="p-2.5">{board.gpioLabel} Line</th>
                          <th className="p-2.5">Port / Alias</th>
                          <th className="p-2.5">Name / Purpose</th>
                          <th className="p-2.5">Current Role</th>
                          <th className="p-2.5 text-right">Quick Assign</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y-2 divide-black/10 dark:divide-white/10 bg-white dark:bg-[#171e19]">
                        {filteredPins.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="p-6 text-center text-neutral-500 font-bold">
                              No GPIO pins match your search filter.
                            </td>
                          </tr>
                        ) : (
                          filteredPins.map((p) => {
                            const isCoin = p.gpio === coinBcm;
                            const isInhibit = p.gpio === inhibitBcm;
                            const isAssignable = p.gpio !== null;

                            return (
                              <tr
                                key={p.physical}
                                className={`hover:bg-black/5 dark:hover:bg-white/5 transition-colors font-medium ${
                                  isCoin ? 'bg-[#ffe17c]/20' : isInhibit ? 'bg-[#e9d5ff]/20' : ''
                                }`}
                              >
                                <td className="p-2.5 font-mono font-bold text-neutral-800 dark:text-neutral-200">
                                  Pin {p.physical}
                                </td>
                                <td className="p-2.5 font-mono font-black">
                                  {p.gpio !== null ? (
                                    <span className={isCoin ? 'text-amber-600 dark:text-[#ffe17c]' : isInhibit ? 'text-purple-600 dark:text-purple-300' : 'text-emerald-600 dark:text-emerald-400'}>
                                      {board.gpioLabel} {p.gpio}
                                    </span>
                                  ) : (
                                    <span className="text-neutral-400">—</span>
                                  )}
                                </td>
                                <td className="p-2.5 font-mono text-neutral-600 dark:text-neutral-300">
                                  {p.portName || (p.wiringPi !== null ? `WP ${p.wiringPi}` : '—')}
                                </td>
                                <td className="p-2.5 font-bold text-black dark:text-white">
                                  {p.name}
                                </td>
                                <td className="p-2.5">
                                  {isCoin && (
                                    <Badge variant="warning" className="text-[10px]">
                                      🪙 Coin Input
                                    </Badge>
                                  )}
                                  {isInhibit && (
                                    <Badge variant="purple" className="text-[10px]">
                                      🔒 Inhibit Out
                                    </Badge>
                                  )}
                                  {!isCoin && !isInhibit && p.type === 'gpio' && (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[11px]">
                                      Available
                                    </span>
                                  )}
                                  {!isCoin && !isInhibit && p.type === 'gpio_output_only' && (
                                    <span className="text-amber-600 dark:text-amber-400 font-bold text-[11px]">
                                      Output Only (Inhibit OK)
                                    </span>
                                  )}
                                  {!isCoin && !isInhibit && p.gpio === null && (
                                    <span className="text-neutral-400 text-[11px]">Power / GND</span>
                                  )}
                                </td>
                                <td className="p-2.5 text-right space-x-1.5">
                                  {isAssignable ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAssignMode('coin');
                                          handlePinClick(p);
                                        }}
                                        disabled={isCoin || !p.interruptCapable}
                                        title={!p.interruptCapable ? 'No hardware edge interrupt (EINT) on this pin' : 'Assign as Coin Input'}
                                        className={`px-2 py-1 rounded-md text-[10px] font-extrabold border-2 border-black transition-all cursor-pointer ${
                                          isCoin
                                            ? 'bg-amber-400 text-black opacity-60 cursor-default'
                                            : !p.interruptCapable
                                              ? 'bg-neutral-200 text-neutral-500 opacity-50 cursor-not-allowed'
                                              : 'bg-[#ffe17c] text-black shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px]'
                                        }`}
                                      >
                                        Set Coin
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setAssignMode('inhibit');
                                          handlePinClick(p);
                                        }}
                                        disabled={isInhibit}
                                        className={`px-2 py-1 rounded-md text-[10px] font-extrabold border-2 border-black transition-all cursor-pointer ${
                                          isInhibit
                                            ? 'bg-purple-300 text-black opacity-60 cursor-default'
                                            : 'bg-[#e9d5ff] text-purple-950 shadow-neo-sm hover:translate-x-[1px] hover:translate-y-[1px]'
                                        }`}
                                      >
                                        Set Inhibit
                                      </button>
                                    </>
                                  ) : (
                                    <span className="text-[10px] font-bold text-neutral-400 italic">Fixed Pin</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Pin Inspector & Hover Details Bar */}
            <div className="p-3 sm:px-6 bg-white dark:bg-[#1c241f] border-t-2 border-black dark:border-[#4a6052] shrink-0">
              {activeInspectPin ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-8 h-8 rounded-lg border-2 border-black flex items-center justify-center font-mono font-black text-xs text-black shrink-0 shadow-neo-sm"
                      style={{
                        backgroundColor: getPinColor(
                          activeInspectPin,
                          coinBcm,
                          inhibitBcm,
                          hoveredPhysical
                        ),
                      }}
                    >
                      {activeInspectPin.physical}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-sm text-black dark:text-white">
                          Physical Pin {activeInspectPin.physical}
                        </span>
                        {activeInspectPin.gpio !== null && (
                          <Badge variant="primary" className="text-[10px]">
                            {activeInspectPin.portName && board.id !== 'rpi'
                              ? `${activeInspectPin.portName} (GPIO ${activeInspectPin.gpio})`
                              : `${board.gpioLabel} ${activeInspectPin.gpio}`}
                          </Badge>
                        )}
                        {activeInspectPin.wiringPi !== null && (
                          <span className="text-[11px] font-mono font-bold text-neutral-500">
                            WiringPi {activeInspectPin.wiringPi}
                          </span>
                        )}
                        <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
                          {activeInspectPin.name}
                        </span>
                      </div>
                      <div className="text-[11px] font-bold text-neutral-500 dark:text-[#b7c6c2] mt-0.5">
                        {activeInspectPin.gpio === coinBcm && (
                          <span className="text-amber-600 dark:text-[#ffe17c]">
                            ● Currently assigned as Coin Input pin
                          </span>
                        )}
                        {activeInspectPin.gpio === inhibitBcm && (
                          <span className="text-purple-600 dark:text-purple-300">
                            ● Currently assigned as Inhibit Output pin
                          </span>
                        )}
                        {activeInspectPin.type === 'gpio' &&
                          activeInspectPin.gpio !== coinBcm &&
                          activeInspectPin.gpio !== inhibitBcm && (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              ✓ Safe general-purpose GPIO (EINT interrupt capable)
                            </span>
                          )}
                        {RESERVED_TYPES.has(activeInspectPin.type) &&
                          activeInspectPin.gpio !== coinBcm &&
                          activeInspectPin.gpio !== inhibitBcm && (
                            <span className="text-amber-600 dark:text-amber-400 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 inline" />
                              {RESERVED_LABELS[activeInspectPin.type] || 'Reserved peripheral'}
                            </span>
                          )}
                        {activeInspectPin.gpio === null && (
                          <span className="text-neutral-400">Power / Ground pin — not software controllable</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {activeInspectPin.gpio !== null && (
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => handlePinClick(activeInspectPin)}
                      className="gap-1.5 shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        Assign to {assignMode === 'coin' ? 'Coin Input' : 'Inhibit Output'} (
                        {activeInspectPin.portName && board.id !== 'rpi'
                          ? activeInspectPin.portName
                          : `${board.gpioLabel} ${activeInspectPin.gpio}`})
                      </span>
                    </Button>
                  )}
                </div>
              ) : (
                <div className="text-xs font-bold text-neutral-500 text-center py-1">
                  Click or hover any pin on the {board.shortLabel} header to inspect and assign it.
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-3 sm:px-6 bg-[#f8f6ee] dark:bg-[#111713] border-t-2 border-black dark:border-[#4a6052] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] font-bold text-neutral-700 dark:text-[#b7c6c2]">
                {[
                  { color: '#22c55e', label: 'Safe GPIO (IRQ)' },
                  { color: '#f59e0b', label: '🪙 Coin Input' },
                  { color: '#c084fc', label: '🔒 Inhibit Out' },
                  { color: '#78716c', label: 'Bus / Output Only' },
                  { color: '#ef4444', label: '3.3V / 5V' },
                  { color: '#475569', label: 'Ground' },
                ].map(({ color, label }) => (
                  <span key={label} className="flex items-center gap-1">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/30"
                      style={{ backgroundColor: color }}
                    />
                    <span>{label}</span>
                  </span>
                ))}
              </div>

              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsModalOpen(false)}
                className="gap-1.5 px-5 font-black"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Done</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
