import { execSync } from 'child_process';
import path from 'path';

/**
 * Worker lives outside npm workspaces — run its maintenance-mode tests from CI.
 */
describe('engage-proxy maintenance mode', () => {
  it('passes maintenance mode unit tests', () => {
    const testFile = path.resolve(
      __dirname,
      '../../../workers/engage-proxy/src/maintenance.test.js'
    );
    execSync(`node --test "${testFile}"`, { stdio: 'pipe', encoding: 'utf8' });
  });
});
