export const DEFAULT_PROJECT_NAME = "Untitled Design";

export function projectNameFromFilename(filename = "") {
  const basename = filename.split(/[\\/]/).pop();
  const words = basename
    .replace(/\.[a-z\d]{1,8}$/i, "")
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

  const title = words.map((word, index) => {
    if (word === word.toUpperCase() && (word.length <= 3 || (index === 0 && words.length > 1))) {
      return word;
    }
    const [first, ...rest] = word === word.toUpperCase() ? [...word.toLowerCase()] : [...word];
    return first.toUpperCase() + rest.join("");
  }).join(" ");

  let name = "";
  for (const character of title) {
    if (name.length + character.length > 100) break;
    name += character;
  }
  return name.trimEnd() || DEFAULT_PROJECT_NAME;
}
