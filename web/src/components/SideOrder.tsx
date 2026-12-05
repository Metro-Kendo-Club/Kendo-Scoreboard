import type { Side } from '@kendo/shared';
import { useState } from 'react';

/** The sides from left to right on screen. */
export type SideOrder = readonly [Side, Side];

const RED_LEFT: SideOrder = ['red', 'white'];
const RED_RIGHT: SideOrder = ['white', 'red'];

/**
 * Which side this screen shows on the left, remembered per device and screen type. It only
 * changes the layout; scores stay keyed by red and white.
 */
export function useSideOrder(screen: 'display' | 'operator', redOnRightByDefault: boolean) {
  const key = `kendo:redOnRight:${screen}`;
  const [redOnRight, setRedOnRight] = useState(() => {
    const saved = localStorage.getItem(key);
    return saved === null ? redOnRightByDefault : saved === 'true';
  });
  const swap = () => {
    localStorage.setItem(key, String(!redOnRight));
    setRedOnRight(!redOnRight);
  };
  return { order: redOnRight ? RED_RIGHT : RED_LEFT, swap };
}
