// The web bundler and Vitest load ?raw imports as source text.
declare module '*?raw' {
  const text: string
  export default text
}
