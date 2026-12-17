import { createContext } from 'react';

/**
 * True inside the way-in frame (AuthFrame). There, on a computer, the way in is a card in the middle
 * of the window (F14), so a sheet opened from it is a centred dialog instead (Jean chose B):
 * BottomSheet marks it `data-way-in` and styles.css does the rest, in the card's media query only.
 * Its own module, so the frame (in the first chunk) does not pull in the drawer.
 */
export const InWayIn = createContext(false);
