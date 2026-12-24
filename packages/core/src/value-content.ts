import { mergeWithEntries, plainFields } from './skill-extend.js';
import type { BlockContent, MixedContent, ObjectContent, Value } from './types/index.js';
import { authoredFields, isNodeOfType } from './utils/content-nodes.js';
import { appendText, deepClone, isTextContent, uniqueConcat } from './utils/index.js';
import { mergeExtendFields } from './value-fields.js';

/**
 * Extract a Value from BlockContent.
 *
 * @internal Shared by the resolvers.
 */
export function extractValue(content: BlockContent): Value {
  switch (content.type) {
    case 'TextContent':
      return content.value;
    case 'ObjectContent':
      return deepClone(plainFields(content));
    case 'ArrayContent':
      return deepClone(content.elements);
    case 'MixedContent':
      return content.text || content.listItems || content.inlineUses
        ? (deepClone(content) as unknown as Value)
        : deepClone(content.properties);
  }
}

/**
 * The dash entries and inline uses of two contents.
 *
 * @internal Shared by the resolvers.
 */
export function mergeAuxiliaryContent(
  target: ObjectContent | MixedContent,
  ext: ObjectContent | MixedContent
): Pick<ObjectContent, 'listItems' | 'inlineUses'> {
  const listItems =
    target.listItems || ext.listItems
      ? uniqueConcat(target.listItems ?? [], ext.listItems ?? [])
      : undefined;
  const inlineUses =
    target.inlineUses || ext.inlineUses
      ? uniqueConcat(target.inlineUses ?? [], ext.inlineUses ?? [])
      : undefined;
  return {
    ...(listItems ? { listItems } : {}),
    ...(inlineUses ? { inlineUses } : {}),
  };
}

/**
 * Merge the content of an `@extend` into a value outside the fields of a skill. A list, a text and
 * an object are joined with the same kind, any other value is replaced.
 *
 * @param replacementKeys - The names with a `!`
 * @internal Shared by the resolvers.
 */
export function mergeContentIntoValue(
  existing: Value,
  extContent: BlockContent,
  replacementKeys: ReadonlySet<string>
): Value {
  const existingMixed = isNodeOfType(existing, 'MixedContent') ? existing : undefined;
  if (existingMixed && extContent.type === 'ObjectContent') {
    return {
      ...(deepClone(existingMixed) as unknown as MixedContent),
      properties: mergeExtendFields(
        existingMixed.properties,
        extContent.properties,
        replacementKeys,
        extContent.loc
      ),
      ...mergeAuxiliaryContent(existingMixed, extContent),
    } as unknown as Value;
  }
  if (existingMixed && extContent.type === 'TextContent') {
    return {
      ...(deepClone(existingMixed) as unknown as MixedContent),
      text: appendText(existingMixed.text, deepClone(extContent)),
    } as unknown as Value;
  }

  // Array merging
  if (Array.isArray(existing) && extContent.type === 'ArrayContent') {
    return uniqueConcat(existing, extContent.elements);
  }

  // Object merging
  if (
    typeof existing === 'object' &&
    existing !== null &&
    !Array.isArray(existing) &&
    extContent.type === 'ObjectContent'
  ) {
    const target = existing as Record<string, Value>;
    return mergeWithEntries(
      target,
      extContent,
      (fields) => mergeExtendFields(target, fields, replacementKeys, extContent.loc),
      replacementKeys
    );
  }

  if (
    typeof existing === 'object' &&
    existing !== null &&
    !Array.isArray(existing) &&
    extContent.type === 'MixedContent'
  ) {
    // A text, a placeholder or a type name has no fields of an author
    const targetProperties = authoredFields(existing) ?? {};
    const targetText = existingMixed?.text ?? (isTextContent(existing) ? existing : undefined);
    const text = extContent.text ? appendText(targetText, extContent.text) : targetText;
    const properties = mergeExtendFields(
      targetProperties,
      extContent.properties,
      replacementKeys,
      extContent.loc
    );
    if (!existingMixed && !text && !extContent.listItems && !extContent.inlineUses) {
      return properties;
    }
    return {
      ...deepClone(extContent),
      ...(text ? { text } : {}),
      properties,
      ...mergeAuxiliaryContent(
        existingMixed ?? {
          type: 'ObjectContent',
          properties: targetProperties,
          loc: extContent.loc,
        },
        extContent
      ),
    } as unknown as Value;
  }

  // TextContent merging
  if (isTextContent(existing) && extContent.type === 'TextContent') {
    return appendText(existing, extContent);
  }

  // Default - extension wins
  return extractValue(extContent);
}
