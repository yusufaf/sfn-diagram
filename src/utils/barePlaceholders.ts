const PLACEHOLDER_NAME_CHAR = /[\w:.-]/;

/**
 * Wraps each `${Name}` placeholder that sits outside a JSON string in quotes.
 *
 * SAM and CloudFormation apply `DefinitionSubstitutions` as text before parsing, so ASL
 * files often hold `"Seconds": ${WaitSeconds}`, which is not JSON until it is filled
 * in. Quoting turns it into `"Seconds": "${WaitSeconds}"`. A placeholder already inside
 * a string, such as `"arn:${AWS::Partition}:..."`, is left alone, and escaped quotes in
 * strings are tracked so they never end one early. A `${` whose name has characters a
 * placeholder can't (spaces, quotes, braces) is copied unchanged.
 *
 * Linear on hostile input: a name never holds `$`, so two name scans never overlap.
 *
 * @param text - JSON text that may contain bare placeholders.
 * @returns The text with every bare placeholder quoted.
 * @example
 * quoteBarePlaceholders('{"Seconds": ${Wait}, "Arn": "arn:${AWS::Partition}:x"}');
 * // '{"Seconds": "${Wait}", "Arn": "arn:${AWS::Partition}:x"}'
 */
export function quoteBarePlaceholders(text: string): string {
    let out = '';
    let inString = false;
    let index = 0;
    while (index < text.length) {
        const char = text[index];
        if (inString) {
            out += char;
            if (char === '\\') {
                out += text[index + 1] ?? '';
                index += 2;
                continue;
            }
            if (char === '"') inString = false;
            index += 1;
            continue;
        }
        if (char === '"') {
            inString = true;
            out += char;
            index += 1;
            continue;
        }
        if (char === '$' && text[index + 1] === '{') {
            let end = index + 2;
            while (end < text.length && PLACEHOLDER_NAME_CHAR.test(text[end])) end += 1;
            if (end > index + 2 && text[end] === '}') {
                out += JSON.stringify(text.slice(index, end + 1));
                index = end + 1;
                continue;
            }
        }
        out += char;
        index += 1;
    }
    return out;
}

/**
 * `JSON.parse`, with a second try for SAM/CloudFormation-style bare placeholders.
 *
 * Valid JSON parses exactly as before. Only when strict parsing fails and the text holds
 * a `${`, the bare placeholders are quoted (see {@link quoteBarePlaceholders}) and the
 * text is parsed again. If that fails too, the original error is thrown, so messages
 * still describe the file as written.
 *
 * @param text - JSON text, without a byte order mark.
 * @returns The parsed value.
 * @throws {SyntaxError} The strict parser's error when neither attempt succeeds.
 * @example
 * parseJsonAllowingPlaceholders('{"Seconds": ${Wait}}'); // { Seconds: '${Wait}' }
 */
export function parseJsonAllowingPlaceholders(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch (error) {
        if (!text.includes('${')) throw error;
        try {
            return JSON.parse(quoteBarePlaceholders(text));
        } catch {
            throw error;
        }
    }
}
