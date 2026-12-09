import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import ApiFeatures from '../../../src/utils/apiFeatures';
import { Query, HydratedDocument } from "mongoose";

describe("Api Features utility",()=>{
    let mockQuery: Partial<Query<HydratedDocument<any>[], HydratedDocument<any>>>;;

    beforeEach(()=>{
        mockQuery={
            find:jest.fn().mockReturnThis(),
            sort:jest.fn().mockReturnThis(),
            select:jest.fn().mockReturnThis(),
            skip:jest.fn().mockReturnThis(),
            limit:jest.fn().mockReturnThis(),
        }as unknown as Query<HydratedDocument<any>[], HydratedDocument<any>>;
    });

    it('should filters correctly' , ()=>{
        const queryString = {name:"phone" , sort:"price"};
        const features = new ApiFeatures(
            mockQuery as unknown as Query<HydratedDocument<any>[], HydratedDocument<any>>, 
            queryString
        ).filter();

        expect(mockQuery.find).toHaveBeenCalledWith({name:"phone"})
        expect(features).toBeInstanceOf(ApiFeatures);
    });

    it('should sorts by given fields' , ()=>{
        const queryString = {sort:"price,-name"};
        const features = new ApiFeatures(
            mockQuery as unknown as Query<HydratedDocument<any>[] , HydratedDocument<any>>,
            queryString
        ).sort();

        expect(mockQuery.sort).toHaveBeenCalledWith("price -name");
        expect(features).toBeInstanceOf(ApiFeatures);
    });

    it('should return just given fields' , ()=>{
        const queryString = {fields:"name,price"};
        const features = new ApiFeatures(
            mockQuery as unknown as Query<HydratedDocument<any>[] , HydratedDocument<any>>,
            queryString
        ).limitFields();

        expect(mockQuery.select).toHaveBeenCalledWith("name price");
        expect(features).toBeInstanceOf(ApiFeatures);

    });

    it('should applies pagination' , ()=>{
        const queryString = {page:2 , limit:5};
        const features = new ApiFeatures(
            mockQuery as unknown as Query<HydratedDocument<any>[] , HydratedDocument<any>>,
            queryString
        ).paginate();

        expect(mockQuery.skip).toHaveBeenCalledWith(5);
        expect(mockQuery.limit).toHaveBeenCalledWith(5);
        expect(features).toBeInstanceOf(ApiFeatures);

    });


    it('should applies pagination by default page:1(skip no thing) , limit:10' , ()=>{
        const queryString = {};
        const features = new ApiFeatures(
            mockQuery as unknown as Query<HydratedDocument<any>[] , HydratedDocument<any>>,
            queryString
        ).paginate();

        expect(mockQuery.skip).toHaveBeenCalledWith(0);
        expect(mockQuery.limit).toHaveBeenCalledWith(10);
        expect(features).toBeInstanceOf(ApiFeatures);

    });

})