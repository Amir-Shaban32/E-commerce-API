import { describe, it, expect, beforeEach, vi } from "vitest";
import { Types } from "mongoose";

import {
  getCartService,
  clearCartService,
  updateCartService,
  addItemService,
} from "../../../src/services/cart.services";

import cartModel from "../../../src/models/cart.model";
import productsModel from "../../../src/models/products.model";
import { cartItem } from "../../../src/types/cart.types";

// Mock the models
vi.mock("../../../src/models/cart.model", () => ({
  default: {
    findOne: vi.fn(),
  },
}));

vi.mock("../../../src/models/products.model", () => ({
  default: {
    findById: vi.fn(),
  },
}));

// Type-safe mock references
const mockedCartModel = cartModel as unknown as {
  findOne: ReturnType<typeof vi.fn>;
};

const mockedProductModel = productsModel as unknown as {
  findById: ReturnType<typeof vi.fn>;
};

describe("Cart services", () => {
  const mockUserId = new Types.ObjectId().toString();
  const mockProductId = new Types.ObjectId().toString();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("get cart with user_id", () => {
    it("should return cart when found", async () => {
      const mockCart = {
        user_id: new Types.ObjectId("123"),
        items: [] as cartItem[],
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);

      const cart = await getCartService(mockUserId);

      expect(mockedCartModel.findOne).toHaveBeenCalledWith({
        user_id: mockUserId,
      });
      expect(cart).toEqual(mockCart);
    });

    it("should return null when cart not found", async () => {
      mockedCartModel.findOne.mockResolvedValue(null);

      const cart = await getCartService(mockUserId);

      expect(cart).toBeNull();
    });
  });

  describe("update cart service", () => {
    it("should update item quantity successfully", async () => {
      const mockCart = {
        user_id: mockUserId,
        items: [
          { product_id: new Types.ObjectId(mockProductId), quantity: 2 },
        ] as cartItem[],
        save: vi.fn().mockResolvedValue(true),
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);

      const updatedCart = await updateCartService(
        mockUserId,
        mockProductId,
        5
      );

      expect(updatedCart.status).toBe(200);
      expect(updatedCart.message).toEqual("Item added to cart successfully");
      expect(mockCart.items[0]?.quantity).toBe(5);
      expect(mockCart.save).toHaveBeenCalled();
    });

    it("should return 404 when cart not found", async () => {
      mockedCartModel.findOne.mockResolvedValue(null);

      const updatedCart = await updateCartService(
        mockUserId,
        mockProductId,
        5
      );

      expect(updatedCart.status).toBe(404);
      expect(updatedCart.message).toEqual("Cart not found");
    });

    it("should return 404 when product not found", async () => {
      mockedCartModel.findOne.mockResolvedValue(null);

      const updatedCart = await updateCartService(
        mockUserId,
        mockProductId,
        5
      );

      expect(updatedCart.status).toBe(404);
      expect(updatedCart.message).toEqual("Product not found");
    });
  });

  describe("add item service", () => {
    it("should add item to cart successfully", async () => {
      const mockCart = {
        user_id: mockUserId,
        items: [] as cartItem[],
        save: vi.fn().mockResolvedValue(true),
      };

      const mockProduct = {
        _id: mockProductId,
        stock_quantity: 10,
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);
      mockedProductModel.findById.mockResolvedValue(mockProduct);

      const cart = await addItemService(mockUserId, mockProductId, 3);

      expect(cart.status).toBe(200);
      expect(cart.message).toEqual("Item added successfully");
      expect(mockCart.items).toHaveLength(1);
      expect(mockCart.items[0]?.quantity).toBe(3);
      expect(mockCart.save).toHaveBeenCalled();
    });

    it("should update item's quantity if existing", async () => {
      const mockCart = {
        user_id: mockUserId,
        items: [
          { product_id: new Types.ObjectId(mockProductId), quantity: 1 },
        ] as cartItem[],
        save: vi.fn().mockResolvedValue(true),
      };
      const mockProduct = {
        _id: mockProductId,
        stock_quantity: 10,
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);
      mockedProductModel.findById.mockResolvedValue(mockProduct);

      const cart = await addItemService(mockUserId, mockProductId, 3);

      expect(cart.status).toBe(200);
      expect(cart.message).toEqual("Item added successfully");
      expect(mockCart.items[0]?.quantity).toBe(4);
      expect(mockCart.save).toHaveBeenCalled();
    });

    it("should return 404 when cart not found", async () => {
      mockedCartModel.findOne.mockResolvedValue(null);

      const cart = await addItemService(mockUserId, mockProductId, 3);

      expect(cart.status).toBe(404);
      expect(cart.message).toEqual("Cart not found");
    });
  });

  describe("clear item service", () => {
    it("should clear entire cart when no product_id provided", async () => {
      const mockCart = {
        user_id: mockUserId,
        items: [
          { product_id: new Types.ObjectId(mockProductId), quantity: 3 },
        ] as cartItem[],
        save: vi.fn().mockResolvedValue(true),
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);

      const clearedCart = await clearCartService(mockUserId);

      expect(clearedCart.status).toBe(200);
      expect(clearedCart.message).toEqual("deleted successfully");
      expect(mockCart.items).toHaveLength(0);
      expect(mockCart.save).toHaveBeenCalled();
    });

    it("should remove one item when product_id provided", async () => {
      const mockCart = {
        user_id: mockUserId,
        items: [
          { product_id: new Types.ObjectId(mockProductId), quantity: 3 },
          { product_id: new Types.ObjectId(), quantity: 4 },
        ] as cartItem[],
        save: vi.fn().mockResolvedValue(true),
      };

      mockedCartModel.findOne.mockResolvedValue(mockCart);

      const clearedCart = await clearCartService(mockUserId, mockProductId);

      expect(clearedCart.status).toBe(200);
      expect(clearedCart.message).toEqual("deleted successfully");
      expect(mockCart.items).toHaveLength(1);
      expect(mockCart.save).toHaveBeenCalled();
    });

    it("should return 404 when cart not found", async () => {
      mockedCartModel.findOne.mockResolvedValue(null);

      const cart = await clearCartService(mockUserId);

      expect(cart.status).toBe(404);
      expect(cart.message).toEqual("Cart not found");
    });
  });
});
