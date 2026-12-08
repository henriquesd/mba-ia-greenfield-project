import { generateVideoSlug } from './slug.util';

describe('generateVideoSlug', () => {
  it('should return an 11-character slug', () => {
    expect(generateVideoSlug()).toHaveLength(11);
  });

  it('should only use URL-safe base64url characters', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateVideoSlug()).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
  });

  it('should not repeat across 1000 draws', () => {
    const slugs = new Set(
      Array.from({ length: 1000 }, () => generateVideoSlug()),
    );
    expect(slugs.size).toBe(1000);
  });
});
