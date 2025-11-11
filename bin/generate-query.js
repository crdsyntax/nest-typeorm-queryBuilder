const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const readline = require('readline');

let tsMorph;
try {
  tsMorph = require('ts-morph');
} catch (error) {
  console.log('Instalando ts-morph automáticamente...');
  const result = spawnSync('npm', ['install', 'ts-morph', '--save-dev'], { stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    console.error('Error al instalar ts-morph. Intenta instalar manualmente: npm install ts-morph --save-dev');
    process.exit(1);
  }
  tsMorph = require('ts-morph');
}

const { Project, ts } = tsMorph;

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

rl.question('Ingrese el nombre del módulo (ej. "booking"): ', (nameModule) => {
  rl.close();

  
  const srcDir = path.join(__dirname, 'src', nameModule);
  if (!fs.existsSync(srcDir)) {
    console.error(`No se encontró el directorio del módulo: src/${nameModule}`);
    process.exit(1);
  }

  const entitiesDir = path.join(srcDir, 'entities');
  const entityPath1 = path.join(entitiesDir, `${nameModule}.entity.ts`);
  const entityPath2 = path.join(srcDir, `${nameModule}.entity.ts`);
  let entityPath = fs.existsSync(entityPath1) ? entityPath1 : entityPath2;

  if (!fs.existsSync(entityPath)) {
    console.error(`No se encontró el archivo de entidad en:\n- ${entityPath1}\n- ${entityPath2}`);
    process.exit(1);
  }

  console.log(`Usando entidad: ${entityPath}`);

  
  const queryBuildersDir = path.join(srcDir, 'queryBuilders');
  if (!fs.existsSync(queryBuildersDir)) {
    fs.mkdirSync(queryBuildersDir);
  }
  const dtoDir = path.join(srcDir, 'dto');
  if (!fs.existsSync(dtoDir)) {
    fs.mkdirSync(dtoDir);
  }

  const project = new Project();
  let sourceFile;
  try {
    sourceFile = project.addSourceFileAtPath(entityPath);
  } catch (error) {
    console.error('Error al cargar el archivo de entidad:', error.message);
    process.exit(1);
  }

  const entityClasses = sourceFile.getClasses().filter(c => c.getDecorators().some(d => d.getName() === 'Entity'));
  if (entityClasses.length === 0) {
    console.error('No se encontró una clase decorada con @Entity');
    process.exit(1);
  }
  const entityClass = entityClasses[0];
  const className = entityClass.getName();
  const alias = className.toLowerCase();

  
  const entityDecorator = entityClass.getDecorator('Entity');
  let tableName = alias;
  if (entityDecorator) {
    const arg = entityDecorator.getArguments()[0];
    if (arg && arg.isKind(ts.SyntaxKind.StringLiteral)) {
      tableName = arg.getLiteralValue();
    }
  }

  
  const properties = entityClass.getProperties();
  let columns = [];
  let relations = [];

  properties.forEach(prop => {
    const propName = prop.getName();

    
    const primaryDec = prop.getDecorator('PrimaryGeneratedColumn');
    if (primaryDec) {
      let type = 'int';
      const options = primaryDec.getArguments()[0];
      if (options) {
        const typeProp = options.getProperty('type');
        if (typeProp) type = typeProp.getLiteralValue() || typeProp.getText().replace(/['"]/g, '');
      }
      columns.push({ name: propName || 'id', type });
      return;
    }

    
    const createDec = prop.getDecorator('CreateDateColumn');
    const updateDec = prop.getDecorator('UpdateDateColumn');
    if (createDec || updateDec) {
      columns.push({ name: propName, type: 'timestamp' });
      return;
    }

    
    const colDec = prop.getDecorator('Column');
    if (colDec) {
      let type = 'string';
      const options = colDec.getArguments()[0];
      if (options) {
        const typeProp = options.getProperty('type');
        if (typeProp) {
          type = typeProp.getLiteralValue() || typeProp.getText().replace(/['"]/g, '').replace(/\(.*\)/, '');
        }
      }
      columns.push({ name: propName, type });
      return;
    }

    
    const manyDec = prop.getDecorator('ManyToOne');
    if (manyDec) {
      const targetArg = manyDec.getArguments()[0];
      const target = targetArg ? targetArg.getText().replace('() => ', '') : '';
      relations.push({ name: propName, type: 'ManyToOne', target });
      return;
    }

    
    const oneDec = prop.getDecorator('OneToMany');
    if (oneDec) {
      const targetArg = oneDec.getArguments()[0];
      const target = targetArg ? targetArg.getText().replace('() => ', '') : '';
      relations.push({ name: propName, type: 'OneToMany', target });
      return;
    }
  });

  
  const indexDecs = entityClass.getDecorators().filter(d => d.getName() === 'Index');
  let indices = [];
  indexDecs.forEach(dec => {
    const arg = dec.getArguments()[0];
    let fields = [];
    if (arg && arg.isKind(ts.SyntaxKind.ArrayLiteralExpression)) {
      fields = arg.getElements().map(el => el.getLiteralValue());
    } else if (arg) {
      const colsProp = arg.getProperty('columns');
      if (colsProp && colsProp.isKind(ts.SyntaxKind.ArrayLiteralExpression)) {
        fields = colsProp.getElements().map(el => el.getLiteralValue());
      }
    }
    if (fields.length > 0) indices.push(fields);
  });
  

  
  function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
  function isDateType(type) {
    return type.includes('date') || type.includes('time') || type.includes('timestamp');
  }
  function isStringType(type) {
    return type.includes('varchar') || type.includes('char') || type.includes('text');
  }
  function isNumberType(type) {
    return type.includes('int') || type.includes('decimal') || type.includes('smallint') || type.includes('float') || type.includes('double');
  }
  function isBooleanType(type) {
    return type.includes('boolean') || type === 'tinyint';
  }
  function getTsType(colType) {
    if (isDateType(colType) || isStringType(colType)) return 'string';
    if (isNumberType(colType)) return 'number';
    if (isBooleanType(colType)) return 'boolean';
    return 'any';
  }

  
  const useEntitiesFolder = fs.existsSync(entitiesDir);

  
  let dtoCode = `import { IsOptional } from 'class-validator'; 

export interface Search${className}Dto {
`;
  columns.forEach(col => {
    dtoCode += `  ${col.name}?: ${getTsType(col.type)};\n`;
    if (isDateType(col.type)) {
      dtoCode += `  ${col.name}Desde?: string;\n`;
      dtoCode += `  ${col.name}Hasta?: string;\n`;
    }
  });
  relations.filter(r => r.type === 'ManyToOne').forEach(rel => {
    dtoCode += `  ${rel.name}Id?: number;\n`;
  });
  relations.filter(r => r.type === 'OneToMany').forEach(rel => {
    const flagName = `include${capitalize(rel.name)}`;
    dtoCode += `  ${flagName}?: boolean;\n`;
  });
  
  dtoCode += `}\n`;

  const dtoFilePath = path.join(dtoDir, `filter-${nameModule}.dto.ts`);
  fs.writeFileSync(dtoFilePath, dtoCode);

  
  let qbCode = `import { Injectable } from "@nestjs/common";
import { EntityManager, SelectQueryBuilder } from "typeorm";
import { ${className} } from "${useEntitiesFolder ? '../entities/' : ''}${nameModule}.entity";
import { Search${className}Dto } from "../dto/filter-${nameModule}.dto";
import dayjs from "dayjs";
import { normalst } from "@/utils/common";

@Injectable()
export class ${className}QueryBuilder {
  constructor(private readonly manager: EntityManager) {}

  search${className}s(filters: Search${className}Dto): SelectQueryBuilder<${className}> {
    let queryBuilder = this.manager
      .getRepository(${className})
      .createQueryBuilder("${alias}");

`;
  
  relations.filter(r => r.type === 'ManyToOne').forEach(rel => {
    qbCode += `    queryBuilder = queryBuilder.leftJoinAndSelect("${alias}.${rel.name}", "${rel.name}");\n`;
  });
  qbCode += `    queryBuilder = queryBuilder.orderBy("${alias}.id", "DESC");\n`;

  
  relations.filter(r => r.type === 'OneToMany').forEach(rel => {
    const capName = capitalize(rel.name);
    qbCode += `
    if (filters.include${capName}) {
      queryBuilder = queryBuilder.leftJoinAndSelect("${alias}.${rel.name}", "${rel.name}");
      
    }
`;
  });

  
  columns.forEach(col => {
    const field = `${alias}.${col.name}`;
    const param = col.name;
    if (isStringType(col.type)) {
      qbCode += `
    if (filters.${param}) {
      queryBuilder = queryBuilder.andWhere("${field} LIKE :${param}", {
        ${param}: \`%\${normalst(filters.${param})}\%\`,
      });
    }
`;
    } else if (isNumberType(col.type)) {
      qbCode += `
    if (filters.${param}) {
      queryBuilder = queryBuilder.andWhere("${field} = :${param}", {
        ${param}: filters.${param},
      });
    }
`;
    } else if (isBooleanType(col.type)) {
      qbCode += `
    if (filters.${param} !== undefined) {
      queryBuilder = queryBuilder.andWhere("${field} = :${param}", {
        ${param}: filters.${param} ? 1 : 0,
      });
    }
`;
    } else if (isDateType(col.type)) {
      qbCode += `
    if (filters.${param}) {
      queryBuilder = queryBuilder.andWhere("${field} = :${param}", {
        ${param}: filters.${param},
      });
    }
    if (filters.${param}Desde) {
      const ${param}DesdeDate = dayjs(filters.${param}Desde, "YYYY-MM-DD").startOf("day").toDate();
      queryBuilder = queryBuilder.andWhere("${field} >= :${param}Desde", {
        ${param}Desde: ${param}DesdeDate,
      });
    }
    if (filters.${param}Hasta) {
      const ${param}HastaDate = dayjs(filters.${param}Hasta, "YYYY-MM-DD").endOf("day").toDate();
      queryBuilder = queryBuilder.andWhere("${field} <= :${param}Hasta", {
        ${param}Hasta: ${param}HastaDate,
      });
    }
    if (filters.${param}Desde && filters.${param}Hasta) {
      const ${param}From = dayjs(filters.${param}Desde, "YYYY-MM-DD").startOf("day").toDate();
      const ${param}To = dayjs(filters.${param}Hasta, "YYYY-MM-DD").endOf("day").toDate();
      queryBuilder = queryBuilder.andWhere("${field} BETWEEN :${param}From AND :${param}To", {
        ${param}From: ${param}From,
        ${param}To: ${param}To,
      });
    }
`;
    }
  });

  
  relations.filter(r => r.type === 'ManyToOne').forEach(rel => {
    qbCode += `
    if (filters.${rel.name}Id) {
      queryBuilder = queryBuilder.andWhere("${rel.name}.id = :${rel.name}Id", {
        ${rel.name}Id: filters.${rel.name}Id,
      });
    }
`;
  });

  
  qbCode += `
    if (filters.id) {
      queryBuilder = queryBuilder.andWhere("${alias}.id = :id", { id: Number(filters.id) });
    }
`;

  

  qbCode += `
    return queryBuilder;
  }
}
`;

  const qbFilePath = path.join(queryBuildersDir, `${nameModule}Query.query.ts`);
  fs.writeFileSync(qbFilePath, qbCode);

  console.log(`¡Generado exitosamente en src/${nameModule}/!`);
  console.log(`- DTO: ${dtoFilePath}`);
  console.log(`- QueryBuilder: ${qbFilePath}`);
  console.log(`Revisa y ajusta joins profundos o filtros especiales (ej. documento en cliente).`);
});