import { Types } from 'mongoose';
import { 
    getCartService,
    clearCartService, 
    updateCartService, 
    addItemService
} from "../../../src/services/cart.services";
import cartModel from '../../../src/models/cart.model';
import { cartItem } from '../../../src/types/cart.types';
import productsModel from "../../../src/models/products.model";

// Mock the models
jest.mock("../models/cart.model");
jest.mock("../models/products.model");


describe('Cart services', () => {

    const mockUserId = new Types.ObjectId().toString();
    const mockProductId = new Types.ObjectId().toString();

    beforeEach(() => {
        jest.clearAllMocks();
    });

    describe('get cart with user_id', () => {

        it('should return cart when found' , async()=>{
            const mockCart={
                user_id:new Types.ObjectId("123"),
                items:[] as cartItem[]
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);

            const cart = await getCartService(mockUserId);

            expect(cartModel.findOne).toHaveBeenCalledWith({user_id:mockUserId});
            expect(cart).toEqual(mockCart);

        });

        it('should return null when cart not found' , async()=>{

            (cartModel.findOne as jest.Mock).mockResolvedValue(null);

            const cart = await getCartService(mockUserId);

            expect(cart).toBeNull();

        });
    });

    describe("update cart service" , ()=>{
        it("should update item quantity successfully",async ()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id:new Types.ObjectId(mockProductId) , quantity:2}
                ] as cartItem[],
                save: jest.fn().mockResolvedValue(true)
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);

            const updatedCart = await updateCartService(mockUserId,mockProductId,5);

            expect(updatedCart.status).toBe(200);
            expect(updatedCart.message).toEqual("Item added to cart successfully");
            expect(mockCart.items[0]?.quantity).toBe(5);
            expect(mockCart.save).toHaveBeenCalled();
        }); 

        it('should return 404 when cart not found' , async()=>{

            (cartModel.findOne as jest.Mock).mockResolvedValue(null);

            const updatedCart = await updateCartService(mockUserId,mockProductId,5);

            expect(updatedCart.status).toBe(404);
            expect(updatedCart.message).toEqual("Cart not found");

        });

        it('should return 404 when product not found' , async()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[]as cartItem[],
                save: jest.fn()
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(null);

            const updatedCart = await updateCartService(mockUserId,mockProductId,5);

            expect(updatedCart.status).toBe(404);
            expect(updatedCart.message).toEqual("Product not found");

        });
    });

    describe("add Item service" , ()=>{
        it('should add item to cart successfully' , async ()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[] as cartItem[] ,
                save:jest.fn().mockResolvedValue(true)
            };

            const mockProduct = {
                _id: mockProductId,
                stock_quantity: 10,
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            (productsModel.findById as jest.Mock).mockResolvedValue(mockProduct);

            const cart = await addItemService(mockUserId,mockProductId,3);

            expect(cart.status).toBe(200);
            expect(cart.message).toEqual("Item added successfully");
            expect(mockCart.items).toHaveLength(1);
            expect(mockCart.items[0]?.quantity).toBe(3);
            expect(mockCart.save).toHaveBeenCalled();
        });

        it('should update item\'s quantity if existing' , async ()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id: new Types.ObjectId(mockProductId), quantity:1}
                ] as cartItem[] ,
                save:jest.fn().mockResolvedValue(true)
            };
            const mockProduct = {
                _id: mockProductId,
                stock_quantity: 10,
            };
            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            (productsModel.findById as jest.Mock).mockResolvedValue(mockProduct);

            const cart = await addItemService(mockUserId,mockProductId,3);

            expect(cart.status).toBe(200);
            expect(cart.message).toEqual("Item added successfully");
            expect(mockCart.items[0]?.quantity).toBe(4);
            expect(mockCart.save).toHaveBeenCalled();
        });

        it('should return 404 when cart not found' , async ()=>{

            (cartModel.findOne as jest.Mock).mockResolvedValue(null);
            const cart = await addItemService(mockUserId,mockProductId,3);

            expect(cart.status).toBe(404);
            expect(cart.message).toEqual("Cart not found");
        });

        it('should return 404 if Invalid product id' , async ()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[] as cartItem[]
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            const cart = await addItemService(mockUserId,"Invalid id",3);
            
            expect(cart.status).toBe(404);
            expect(cart.message).toEqual("Invalid Product Id");
        });

        it('should return 400 if quantity = 0' , async ()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[] as cartItem[]
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            const cart = await addItemService(mockUserId,mockProductId,0);
            
            expect(cart.status).toBe(400);
            expect(cart.message).toEqual("Quantity must be greater than zero");
        });

        it('should return 404 if product not found' , async ()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[] as cartItem[]
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            (productsModel.findById as jest.Mock).mockResolvedValue(null);

            const cart = await addItemService(mockUserId,mockProductId,8);
            
            expect(cart.status).toBe(404);
            expect(cart.message).toEqual("Quantity must be greater than zero");
        });

        it("should return 409 when insufficient stock for new item" , async ()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[] as cartItem[]
            };

            const mockProduct = {
                _id: mockProductId,
                stock_quantity: 10,
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            (productsModel.findById as jest.Mock).mockResolvedValue(mockProduct);

            const cart = await addItemService(mockUserId,mockProductId,20);

            expect(cart.status).toBe(409);
            expect(cart.message).toEqual("Insufficient stock available for the requested quantity");

        });

        it("should return 409 when insufficient stock for existing item" , async ()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id:new Types.ObjectId(mockProductId) , quantity:6}
                ] as cartItem[]
            };

            const mockProduct = {
                _id: mockProductId,
                stock_quantity: 10,
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);
            (productsModel.findById as jest.Mock).mockResolvedValue(mockProduct);

            const cart = await addItemService(mockUserId,mockProductId,20);

            expect(cart.status).toBe(409);
            expect(cart.message).toEqual("Insufficient stock available for the requested quantity");

        });
    });

    describe('Clear Item service' , ()=>{
        it("should clear entire cart when no product_id provided" , async()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id:new Types.ObjectId(mockProductId) , quantity:3}
                ] as cartItem[],
                save:jest.fn().mockResolvedValue(true)
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);

            const clearedCart = await clearCartService(mockUserId);

            expect(clearedCart.status).toBe(200);
            expect(clearedCart.message).toEqual("deleted successfully");
            expect(mockCart.items).toHaveLength(0);
            expect(mockCart.save).toHaveBeenCalled();
        });

        it("should remov one item when product_id provided" , async()=>{
            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id:new Types.ObjectId(mockProductId) , quantity:3},
                    {product_id:new Types.ObjectId() , quantity:4}
                ] as cartItem[],
                save:jest.fn().mockResolvedValue(true)
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);

            const clearedCart = await clearCartService(mockUserId , mockProductId);

            expect(clearedCart.status).toBe(200);
            expect(clearedCart.message).toEqual("deleted successfully");
            expect(mockCart.items).toHaveLength(1);
            expect(mockCart.save).toHaveBeenCalled();
        });

        it("should return 404 when cart not found", async()=>{

            (cartModel.findOne as jest.Mock).mockResolvedValue(null);

            const cart = await clearCartService(mockUserId);

            expect(cart.status).toBe(404);
            expect(cart.message).toEqual("Cart not found");
        });

        it("should return 404 when product not found in cart", async()=>{

            const mockCart = {
                user_id:mockUserId,
                items:[
                    {product_id:new Types.ObjectId(mockProductId) , quantity:3}
                ] as cartItem[]
            };

            (cartModel.findOne as jest.Mock).mockResolvedValue(mockCart);

            const cart = await clearCartService(mockUserId , "Invalid id");

            expect(cart.status).toBe(404);
            expect(cart.message).toEqual("Product not found");
        });
    })
});