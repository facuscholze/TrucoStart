import { describe, expect, it } from 'vitest';
import { describeStartupError } from '../src/index.js';

describe('describeStartupError (ISSUE-035)', () => {
  it('encadena las causas y borra las URLs, que llevan usuario y clave', () => {
    const error = new Error('No se pudo abrir la base de PostgreSQL', {
      cause: new Error('falló postgresql://truco:secreta@db:5432/truco y redis://:otra@cache:6379'),
    });

    const description = describeStartupError(error);

    expect(description).toBe('No se pudo abrir la base de PostgreSQL: falló <url> y <url>');
    expect(description).not.toContain('secreta');
  });

  it('usa el primer error de un AggregateError sin mensaje propio', () => {
    const error = new Error('Redis no responde', {
      cause: new AggregateError([new Error('connect ECONNREFUSED 127.0.0.1:6379')], ''),
    });

    expect(describeStartupError(error)).toBe(
      'Redis no responde: connect ECONNREFUSED 127.0.0.1:6379',
    );
  });

  it('deja en una línea los mensajes de varias líneas', () => {
    expect(describeStartupError(new Error('Failed query: SELECT 1\nparams: '))).toBe(
      'Failed query: SELECT 1 params: ',
    );
  });
});
