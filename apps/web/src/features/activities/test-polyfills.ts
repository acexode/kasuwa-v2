// ProseMirror measures layout, which jsdom does not implement. These stubs make editing work in tests.
const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) } as DOMRect;
const rects = (): DOMRectList => ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;

if (typeof Range !== 'undefined') {
  Range.prototype.getBoundingClientRect ??= () => rect;
  Range.prototype.getClientRects ??= rects;
}
if (typeof Element !== 'undefined') Element.prototype.getClientRects ??= rects;
if (typeof document !== 'undefined') document.elementFromPoint ??= () => null;
(Text.prototype as unknown as { getClientRects?: () => DOMRectList }).getClientRects ??= rects;
