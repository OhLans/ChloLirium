import { createCharacterListReader } from '../public/scripts/util/character-list-response.js';

const response = (body, tag) => new Response(body, { headers: tag ? { ETag: tag } : {} });

test('revalidation restores nested extension data without reusing mutable cards', async () => {
    const read = createCharacterListReader();
    const body = '[{"name":"Atlas","data":{"extensions":{"map":3}}}]';
    const old = await read(response(body, '"a"'));
    old[0].data.extensions.map = -1;
    const validated = response(body, '"a"');
    const fresh = await read(validated);
    expect(validated.bodyUsed).toBe(true);
    expect(fresh).toEqual([{ name: 'Atlas', data: { extensions: { map: 3 } } }]);
    expect(fresh[0]).not.toBe(old[0]);
});

test('a changed, absent, malformed or oversized source cannot substitute a stale list', async () => {
    const read = createCharacterListReader(12);
    await read(response('[1]', '"a"'));
    await expect(read(response('bad json', '"b"'))).rejects.toThrow();
    await expect(read(response('[2]', '"b"'))).resolves.toEqual([2]);
    await expect(read(response('[3]'))).resolves.toEqual([3]);
    const big = '[1,2,3,4,5,6,7,8]';
    await read(response(big, '"large"'));
    // The oversized representation has no separate copy: the next read must consume its body.
    await expect(read(response('invalid', '"large"'))).rejects.toThrow();
});
