// A test makes its agencies and looks at the result outside any request, so its own questions go over all agencies. What it sends through the
// server does not: every request starts closed (src/app.ts).
import { setDefaultWay } from '../src/db/scope.js';

setDefaultWay('test');
