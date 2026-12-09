import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import {generateTokens} from '../../../src/utils/jwt';

describe('JWT utility' , ()=>{
    it('should return access and refresh tokens' , ()=>{
        const userPayload = { username:"Amir", role:2100 ,id:598492};
        const { accessToken, refreshToken } = generateTokens(userPayload);
        expect(accessToken).toBeDefined();
        expect(refreshToken).toBeDefined();
        expect(typeof accessToken).toBe('string');
        expect(typeof refreshToken).toBe('string'); 
    })
})