import { describe, expect, it } from 'vitest';
import { parseJsonAllowingPlaceholders, quoteBarePlaceholders } from '../src/utils/barePlaceholders';

describe('quoteBarePlaceholders', () => {
    it('quotes a placeholder in a value position', () => {
        expect(quoteBarePlaceholders('{"Seconds": ${Wait}}')).toBe('{"Seconds": "${Wait}"}');
    });

    it('quotes placeholders in arrays and after commas', () => {
        expect(quoteBarePlaceholders('[${A},${B}]')).toBe('["${A}","${B}"]');
    });

    it('leaves a placeholder inside a string alone', () => {
        const text = '{"Resource": "arn:${AWS::Partition}:lambda:${AWS::Region}:x"}';
        expect(quoteBarePlaceholders(text)).toBe(text);
    });

    it('tracks escaped quotes so a string does not end early', () => {
        const text = '{"Comment": "say \\"${Name}\\" here", "Seconds": ${Wait}}';
        expect(quoteBarePlaceholders(text)).toBe(
            '{"Comment": "say \\"${Name}\\" here", "Seconds": "${Wait}"}',
        );
    });

    it('accepts colons, dots and dashes in names', () => {
        expect(quoteBarePlaceholders('${AWS::Region}')).toBe('"${AWS::Region}"');
        expect(quoteBarePlaceholders('${my-param.v2}')).toBe('"${my-param.v2}"');
    });

    it('copies a ${ with no valid name unchanged', () => {
        expect(quoteBarePlaceholders('{"a": ${not valid}}')).toBe('{"a": ${not valid}}');
        expect(quoteBarePlaceholders('{"a": ${}}')).toBe('{"a": ${}}');
        expect(quoteBarePlaceholders('{"a": ${Open')).toBe('{"a": ${Open');
        expect(quoteBarePlaceholders('[${${Inner}]')).toBe('[${"${Inner}"]');
        expect(quoteBarePlaceholders('[${Name$}]')).toBe('[${Name$}]');
    });

    it('returns text with no placeholders unchanged', () => {
        const text = '{"StartAt": "A", "States": {"A": {"Type": "Succeed"}}}';
        expect(quoteBarePlaceholders(text)).toBe(text);
    });
});

describe('parseJsonAllowingPlaceholders', () => {
    it('parses valid JSON exactly as JSON.parse does', () => {
        const text = '{"Seconds": 5, "Note": "${kept}"}';
        expect(parseJsonAllowingPlaceholders(text)).toEqual(JSON.parse(text));
    });

    it('reads a bare placeholder as its own string', () => {
        expect(parseJsonAllowingPlaceholders('{"Seconds": ${Wait}}')).toEqual({ Seconds: '${Wait}' });
    });

    it('throws the strict parser error when the text is broken for another reason', () => {
        let strictMessage = '';
        try {
            JSON.parse('{"Seconds": ${Wait},}');
        } catch (error) {
            strictMessage = (error as Error).message;
        }
        expect(() => parseJsonAllowingPlaceholders('{"Seconds": ${Wait},}')).toThrow(strictMessage);
    });

    it('throws for invalid JSON without any placeholder', () => {
        expect(() => parseJsonAllowingPlaceholders('{not json')).toThrow(SyntaxError);
    });
});
