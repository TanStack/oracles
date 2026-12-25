let count = 0

export const increment = () => {
  count = (count + 1) % 3
}

export const reset = () => {
  count = 0
}

export const bounded = () => count >= 0 && count <= 2
