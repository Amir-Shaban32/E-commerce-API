import { Request,Response } from "express";
import { checkOwnershipOrAdmin } from "../middlewares/checkOwner";
import { getParam } from "../utils/params";
import {
    getCategoriesServices,
    getCategoryService,
    addCategoryService, 
    updatedCategoryService,
    deleteCategoryService
} from "../services/categories.services";

//get all Categories
export const getCategories = async (req:Request , res:Response)=>{
    try{
        const features = getCategoriesServices(req.query);
        const categories = await features.model;

        res.json({
            status: "success",
            length: categories.length,
            data: categories
        });
    } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        res.status(500).json({
            status: "fail",
            message: err.message
        })
    };
}

// get specific Category
export const getCategory = async (req:Request , res:Response)=>{
    try{
        const id = getParam(req.params.id);
        if(!id) return res.status(400).json({message:"Missing category Id!"});

        const category = await getCategoryService(id);
        if(category.status===404)    return res.status(404).json({message:category.message});

        res.json({
            status: "success",
            data: category
        });        

    } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        res.status(500).json({
            status: "fail",
            message: err.message
        })
    };
}

// add Category
export const addCategory = async (req:Request , res:Response) =>{

    try{
        const newCategory = req.body;
        if(!newCategory) return res.status(400).json({message:"Missing category details"});

        const category = await addCategoryService(newCategory);
        if(category.status===409)   return res.status(409).json({message:'Category already exists!'});
        if(!checkOwnershipOrAdmin(category.category , req))  return res.status(403).json({ message: "Forbidden" });

        if (category.status === 400) {
            return res.status(400).json({
                status: "fail",
                message: category.message
            });
        }

        res.json({
            status: "success",
            message:category.message,
            data: category
        });
    } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        res.status(500).json({
            status: "fail",
            message: err.message
        })
    };
}

// update existing Category
export const updateCategory = async (req:Request , res:Response) =>{
    try{
        const id = getParam(req.params.id);
        if(!id) return res.status(400).json({message:"Missing Id!"});
        
        const product = await updatedCategoryService(id,req.body);
        if(!checkOwnershipOrAdmin(product , req))  return res.status(403).json({ message: "Forbidden" });
        if(product.status === 404) return res.status(404).json({ message: product.message });

        if (product.status === 400) {
            return res.status(400).json({
                status: "fail",
                message: product.message
            });
        }

        res.json({
            status: "success",
            message:product.message,
            data: product.category
        });

    } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        res.status(500).json({
            status: "fail",
            message: err.message
        })
    };
};

//delete existing Category
export const deleteCategory = async (req:Request , res:Response) =>{
    try{

        const id = getParam(req.params.id);
        if(!id) return res.status(400).json({message:"Missing Category Id!"});

        const category = await getCategoryService(req.id);
        if (!category) return res.status(404).json({ message: "Category not found!" });
        if(!checkOwnershipOrAdmin(category , req))  
            return res.status(403).json({ message: "Forbidden" });

        const deletedCategory = await deleteCategoryService(id);
        if(deletedCategory.status === 404) return res.status(404).json({ message: "Category not found!" });
        
        res.json({
            status: "success",
            message: "Category deleted successfully"
        });

    } catch (error: unknown) {
        const err = error instanceof Error ? error : new Error(String(error));
        res.status(500).json({
            status: "fail",
            message: err.message
        })
    };
};
