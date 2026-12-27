import { expect, it } from 'vitest';
import { parseBackendError } from './backendError';

it.each([
    ['API PATCH /api/metadata/1 returned HTTP 409: {"detail":"changed"}', 409, 'changed'],
    ['PATCH /backend/metadata/1 failed (409): {"detail":"changed"}', 409, 'changed'],
    ['GET /backend/x failed (502): {"ok":false,"error":"Backend unavailable"}', 502, 'Backend unavailable'],
    ['PUT /backend/x failed (422): {"detail":[{"msg":"too long"}]}', 422, '[{"msg":"too long"}]'],
    ['API GET /api/x returned HTTP 500', 500, 'API GET /api/x returned HTTP 500'],
    ['API GET /api/x returned HTTP 500: <html>', 500, '<html>'],
    ['API GET /api/x timed out after 10000ms', null, 'API GET /api/x timed out after 10000ms'],
])('reads %s', (text, status, message) => {
    expect(parseBackendError(new Error(text))).toEqual({ status, message });
});
