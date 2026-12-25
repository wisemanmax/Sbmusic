/* what the snake can wear. `need` reads the player's own record and says how far along they are. */
export const SKINS = {
  slime: { name: 'slime', a: '#5fe01a', b: '#1d5a00', c: '#d9ff9f', rim: '#c8ff80', how: 'yours from the start', need: () => [1, 1] },
  alien: { name: 'alien', a: '#9b3cff', b: '#2b0a5a', c: '#e4c4ff', rim: '#d08bff', how: 'finish 2 songs', need: (p) => [p.done, 2] },
  ghost: { name: 'ghost', a: '#cfd6cc', b: '#2b2f2a', c: '#ffffff', rim: '#ffffff', how: 'finish 5 songs', need: (p) => [p.done, 5] },
  blood: { name: 'blood', a: '#d9101f', b: '#3a0006', c: '#ffb09a', rim: '#ff6a4a', how: 'take the king’s crown on 3 songs', need: (p) => [p.crowns, 3] },
  ice: { name: 'ice', a: '#1fc8ff', b: '#063a6a', c: '#dff8ff', rim: '#9ff0ff', how: 'get an S on 3 songs', need: (p) => [p.s, 3] },
  gold: { name: 'gold', a: '#e09a12', b: '#5a3000', c: '#fff0b8', rim: '#ffe48a', how: 'crown the whole tape', need: (p) => [p.crowns, p.total] },
};
