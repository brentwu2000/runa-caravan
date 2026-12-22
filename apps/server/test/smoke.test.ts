import { describe, expect, it } from 'vitest';
import { describeServer } from '../src/index.js';

describe('server', () => {
  it('links against core', () => {
    expect(describeServer()).toContain('core 0.0.0');
  });
});
