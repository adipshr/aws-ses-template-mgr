"use strict";
const Env = use("Env");
const AWS = require("aws-sdk");

// Get the AWS credentials and region from the .env file
const accessKeyId = Env.get("AWS_ACCESS_KEY_ID");
const secretAccessKey = Env.get("AWS_SECRET_ACCESS_KEY");
const region = Env.get("AWS_REGION");

// Configure AWS with IAM user credentials
AWS.config.update({
  accessKeyId: accessKeyId,
  secretAccessKey: secretAccessKey,
  region: region,
});

// Templates are read and saved with the SES v2 API. The v1 getTemplate call returns
// emojis outside the basic Unicode range as backslash-u escape text, and saving that
// text back stores the escape code in the template instead of the emoji.
// v1 and v2 share the same template store.
const toTemplateContent = (body) => ({
  Subject: body.SubjectPart,
  Html: body.HtmlPart,
  Text: body.TextPart,
});

class SesTemplateController {
  getDynamicFields(contentStr) {
    // a helper function which will convert a string into an array of any mustache dynamic fields
    let dynamicFieldsArr = [];
    if (contentStr) {
      const matchRegex = contentStr.match(/{{\s*[\w\.]+\s*}}/g); // match on any mustache templates
      if (matchRegex) {
        dynamicFieldsArr = matchRegex.map(function (x) {
          return x.match(/[\w\.]+/)[0];
        });
      }
    }

    return dynamicFieldsArr;
  }

  async createTemplate({ request, response }) {
    const requestBody = request.post();

    const sesv2 = new AWS.SESV2();

    const params = {
      TemplateName: requestBody.TemplateName /* required */,
      TemplateContent: toTemplateContent(requestBody),
    };

    try {
      await sesv2.createEmailTemplate(params).promise();
      response.send(200, "Created");
    } catch (err) {
      response.status(500);
      response.send(err);
    }
  }

  async listTemplates({ request, response }) {
    const sesv2 = new AWS.SESV2();

    try {
      // v2 returns templates in pages, so keep fetching until there is no NextToken
      const templates = [];
      let nextToken;
      do {
        const page = await sesv2
          .listEmailTemplates({ PageSize: 100, NextToken: nextToken })
          .promise();
        templates.push(...page.TemplatesMetadata);
        nextToken = page.NextToken;
      } while (nextToken);

      // return the same shape as the v1 API, which the frontend expects
      response.status(200);
      response.send({
        items: {
          TemplatesMetadata: templates.map((t) => ({
            Name: t.TemplateName,
            CreatedTimestamp: t.CreatedTimestamp,
          })),
        },
      });
    } catch (err) {
      response.status(500);
      response.send(err);
    }
  }

  async getTemplate({ request, response }) {
    const requestParams = request.params;

    const sesv2 = new AWS.SESV2();

    const params = {
      TemplateName: requestParams.TemplateName,
    };

    try {
      const data = await sesv2.getEmailTemplate(params).promise();
      console.log("getTemplate data: ", data);
      response.status(200);

      // return the same shape as the v1 API, which the frontend expects
      const { Subject, Html, Text } = data.TemplateContent;
      const template = {
        TemplateName: data.TemplateName,
        SubjectPart: Subject,
        HtmlPart: Html,
        TextPart: Text,
      };

      // get 'SubjectPart', 'HtmlPart', 'TextPart' dynamic fields
      let dynamicFieldsArr = [];
      dynamicFieldsArr = [
        ...dynamicFieldsArr,
        ...this.getDynamicFields(Subject),
      ]; // SubjectPart
      dynamicFieldsArr = [...dynamicFieldsArr, ...this.getDynamicFields(Text)]; // TextPart
      dynamicFieldsArr = [...dynamicFieldsArr, ...this.getDynamicFields(Html)]; // HtmlPart

      dynamicFieldsArr = Array.from(new Set(dynamicFieldsArr)); // removes any dupes

      template["dynamicFields"] = dynamicFieldsArr; // add the dynamicFields to the payload
      response.send({ data: template });
    } catch (err) {
      response.status(500);
      response.send(err);
    }
  }

  async updateTemplate({ request, response }) {
    const requestBody = request.post();

    const sesv2 = new AWS.SESV2();

    const params = {
      TemplateName: requestBody.TemplateName /* required */,
      TemplateContent: toTemplateContent(requestBody),
    };

    console.log("Updating template with params: ", params);

    try {
      await sesv2.updateEmailTemplate(params).promise();
      response.send(200);
    } catch (err) {
      response.status(500);
      response.send(err);
    }
  }

  async deleteTemplate({ request, response }) {
    const requestParams = request.params;

    const sesv2 = new AWS.SESV2();

    const params = {
      TemplateName: requestParams.TemplateName /* required */,
    };

    try {
      await sesv2.deleteEmailTemplate(params).promise();
      response.send(200);
    } catch (err) {
      response.status(500);
      response.send(err);
    }
  }

  async sendTemplate({ request, response }) {
    const requestBody = request.post();
    const params = {
      Destination: {
        /* required */ ToAddresses: [requestBody.toAddress],
      },
      Source: requestBody.source /* required */,
      Template: requestBody.templateName /* required */,
      TemplateData: requestBody.templateData /* required */,
    };

    const ses = new AWS.SES();

    await new Promise((resolve, reject) => {
      ses.sendTemplatedEmail(params, function (err, data) {
        if (err) {
          // an error occurred
          console.log(err, err.stack);
          reject(err);
        } else {
          resolve(data); // successful response
        }
      });
    })
      .then((data) => {
        response.send(200);
      })
      .catch((err) => {
        response.status(500);
        response.send(err);
      });
  }
}

module.exports = SesTemplateController;
