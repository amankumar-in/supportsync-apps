// Plain-language validation messages for every API field (instead of Zod's technical defaults).
import { count } from '../lib/words.js';
import { z } from 'zod';
z.config({
    customError: (issue) => {
        if (issue.code === 'too_big' && issue.origin === 'string')
            return `Use ${count(String(issue.maximum), 'character')} or fewer.`;
        if (issue.code === 'too_small' && issue.origin === 'string')
            return Number(issue.minimum) <= 1 ? 'This field is required.' : `Use at least ${count(String(issue.minimum), 'character')}.`;
        if (issue.code === 'too_big' && issue.origin === 'number')
            return `Enter a number up to ${Number(issue.maximum).toLocaleString('en-US')}.`;
        if (issue.code === 'too_small' && issue.origin === 'number')
            return `Enter a number of at least ${Number(issue.minimum).toLocaleString('en-US')}.`;
        if (issue.code === 'invalid_type' && issue.input === undefined)
            return 'This field is required.';
        if (issue.code === 'invalid_value')
            return 'Choose one of the options.';
        if (issue.code === 'invalid_format' && issue.format === 'email')
            return 'Enter a valid email address.';
        if (issue.code === 'invalid_format' && (issue.format === 'datetime' || issue.format === 'date'))
            return 'Enter a valid date.';
        return undefined;
    },
});
