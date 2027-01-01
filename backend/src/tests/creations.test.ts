import { describe, it, expect } from 'vitest';
import { handleListCreations } from '../routes/creations.js';

describe('Creations Routes Smoke Tests', () => {
  it('should export list creations handler', () => {
    expect(typeof handleListCreations).toBe('function');
  });
});
