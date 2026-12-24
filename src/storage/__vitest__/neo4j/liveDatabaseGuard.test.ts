import { describe, expect, it } from 'vitest';

import { liveDatabaseConfig } from '../../../__test-utils__/liveDatabase.js';

describe('live-database test guard', () => {
  it.each(['bolt://localhost:7687', 'bolt://127.0.0.1:17687', 'neo4j://[::1]:7687'])(
    'accepts %s',
    uri => {
      expect(liveDatabaseConfig({ NEO4J_URI: uri }).uri).toBe(uri);
    }
  );

  it.each([
    'bolt://db.example.com:7687',
    'neo4j+s://10.0.0.5:7687',
    'bolt://localhost.example.com:7687',
    'bolt://localhost@db.example.com:7687',
  ])('refuses %s', uri => {
    expect(() => liveDatabaseConfig({ NEO4J_URI: uri })).toThrow('on this machine');
  });
});
