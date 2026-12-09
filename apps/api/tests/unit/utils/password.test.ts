import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import {comparePassword , hashePassword} from '../../../src/utils/password';

describe('Password with bcrypt utility' , ()=>{
    it('should hash and compare password correctly' , async ()=>{
        const plain = "grEo__200";
        const hashedPassword = await hashePassword(plain);
        expect(hashedPassword).not.toBe(plain);

        const isMatch = await comparePassword(plain , hashedPassword);
        expect(isMatch).toBe(true);
    })

    it('should fail when password don\'t match' , async ()=>{
        const hashedPassword = await hashePassword('something');
        const isMatch = await comparePassword('somewrong' , hashedPassword);
        expect(isMatch).toBe(false);
    })
});