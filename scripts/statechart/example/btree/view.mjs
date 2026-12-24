export const title = 'BTree occupancy by observed key count'
export const state = ({ size }) =>
  size === 0
    ? 'Empty'
    : size === 1
      ? 'One key'
      : size <= 8
        ? '2 to 8 keys'
        : size <= 20
          ? '9 to 20 keys'
          : size === 21
            ? '21 keys'
            : '22 to 43 keys'
export const step = (action) =>
  ({
    Grow: 'Add one',
    Shrink: 'Lose one',
    Stay: 'Same size',
    Clear: 'Drop to zero',
  })[action]
export const group = ({ size }) =>
  size === 0
    ? 'Empty'
    : size <= 20
      ? 'Within initial finite count'
      : 'Beyond 20'
export const colors = {
  Empty: 'blue',
  'Within initial finite count': 'teal',
  'Beyond 20': 'purple',
}
